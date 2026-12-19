import { randomUUID } from 'node:crypto'
import { citationList, countWords, joinSections, splitSections } from '@shared/sections'
import type { ProjectSummary, SessionSummary, Story, StoryAnalysis, StoryCheck, StoryDocKind, StoryEstimate, StoryOptions, StoryProgress, StorySetup, StorySource } from '@shared/types'
import type { AiJobs } from '../ai/jobs'
import type { Store, StoryData } from '../db'
import { redact } from '@shared/redact'
import { analysisText, eventLine, joinAnalyses, orderEvents, parseReply, plainText, readConnections, readEvents, type Reading } from './analyse'
import { applyIssues, claimedWork, groupSections, sectionsOf, tidyDocument, unknownQuotes, type DocSection } from './check'
import { buildHistory, findCandidates, findGaps, findLostSessions, fingerprint, outline, sourceText, stamp, toChunks, type Chunk, type StoryHistory, type StoryRequest } from './collect'
import { CASE_SYSTEM, CHECK_SYSTEM, CONNECT_SYSTEM, EVENTS_SYSTEM, INTERVIEW_SYSTEM, JOURNEY_SYSTEM, SECTION_SYSTEM } from './prompts'

interface Run {
  (system: string, input: string): Promise<{ text: string; model: string | null }>
  /** Stops whatever else is still running, once one part has failed. */
  stop(): void
}

/** How many times Claude runs side by side. */
const AT_ONCE = 3
const CONNECT_LIMIT = 260_000
const SOURCE_LIMIT = 200_000
const WRITERS: Record<StoryDocKind, { system: string; task: string }> = {
  journey: { system: JOURNEY_SYSTEM, task: 'Write the full account of how this product was built.' },
  case: { system: CASE_SYSTEM, task: 'Write the case study.' },
  interview: { system: INTERVIEW_SYSTEM, task: 'Write the interview notes.' },
}

async function pool<T, R>(claude: Run, items: T[], run: (item: T, index: number) => Promise<R>, size = AT_ONCE): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  let failed = false
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length && !failed) {
      const index = next++
      try {
        results[index] = await run(items[index]!, index)
      } catch (error) {
        if (!failed) claude.stop()
        failed = true
        throw error
      }
    }
  }))
  return results
}

const isAbort = (error: unknown) => error instanceof DOMException && error.name === 'AbortError'

/** Asks for JSON, reads it with `read`, and explains the mistake once if the reply cannot be used. */
async function askJson<T>(run: Run, system: string, input: string, read: (reply: Record<string, any>) => T): Promise<{ value: T; model: string | null }> {
  const first = await run(system, input)
  try {
    return { value: read(parseReply(first.text)), model: first.model }
  } catch (error) {
    const second = await run(system, `${input}\n\nYour last reply could not be used: ${error instanceof Error ? error.message : error} Reply again with the complete JSON object only.`)
    return { value: read(parseReply(second.text)), model: second.model }
  }
}

export class StoryJobs {
  constructor(private readonly store: Store, private readonly ai: AiJobs, private readonly roots: () => string[]) {}

  /* ----------------------------------------------------------- choosing */

  setup(project: ProjectSummary, all: ProjectSummary[]): StorySetup {
    const candidates = findCandidates(this.store, project, all)
    const last = this.store.storyRows(project.id)[0]
    if (last) {
      // Start from the choice made last time. Sessions that are new since then keep their default.
      const offered = new Set(last.data.offered)
      const chosen = new Set(last.data.sessionIds)
      for (const c of candidates) if (offered.has(c.sessionId)) c.selected = chosen.has(c.sessionId)
    }
    const sessions = all.flatMap((p) => p.sessions)
    const gaps = findGaps(this.store, project.sessions, all, findLostSessions(this.roots(), project, new Set([...sessions.map((s) => s.id), ...this.store.deletedSessions()])))
    return { candidates, gaps, context: last?.data.context ?? '', includeInterview: last ? this.store.storyDocs(last.id).some((d) => d.kind === 'interview') : true, hasStory: !!last }
  }

  private static chunkKey = (chunk: Chunk) => fingerprint(EVENTS_SYSTEM, chunk.text)

  estimate(sessions: SessionSummary[], options: StoryOptions): StoryEstimate {
    const history = buildHistory(this.store, sessions)
    const chunks = toChunks(history.requests)
    const reused = options.readAgain ? 0 : chunks.filter((c) => this.store.remembered(StoryJobs.chunkKey(c))).length
    const unread = options.readAgain ? chunks : chunks.filter((c) => !this.store.remembered(StoryJobs.chunkKey(c)))
    const docs = options.includeInterview ? 3 : 2
    // Writing and checking work from the notes, plus the requests each section cites.
    const notes = Math.min(history.characters * 0.35, CONNECT_LIMIT)
    const characters = unread.reduce((n, c) => n + c.text.length, 0) + notes * (docs + 2) + Math.min(history.characters, SOURCE_LIMIT * 2)
    const checks = Math.max(1, Math.min(6, Math.ceil(history.characters / SOURCE_LIMIT)))
    return { requests: history.requests.length, repeated: history.repeated.length, approxTokens: Math.round(characters / 3.8), parts: unread.length, reused, runs: unread.length + 1 + docs + checks, redactions: history.redactions }
  }

  /* --------------------------------------------------------- generating */

  generate(project: ProjectSummary, all: ProjectSummary[], options: StoryOptions, jobId: string): Promise<void> {
    return this.ai.job(jobId, async (signal) => {
      const run = this.runner(signal)
      const report = (progress: StoryProgress) => this.ai.emit({ jobId, type: 'progress', progress })
      const everything = all.flatMap((p) => p.sessions)
      const sessions = everything.filter((s) => options.sessionIds.includes(s.id))
      const history = buildHistory(this.store, sessions)
      if (!history.requests.length) throw new Error('The sessions you picked have no requests to read.')
      const gaps = findGaps(this.store, sessions, all, findLostSessions(this.roots(), project, new Set([...everything.map((s) => s.id), ...this.store.deletedSessions()])))
      const context = redact(options.context.trim())

      const { events, unread } = await this.read(run, history, options.readAgain, report)
      if (unread.length) gaps.push(`Claude’s notes do not mention ${unread.length === 1 ? 'request' : 'requests'} ${unread.map((n) => `#${n}`).join(', ')}, even after a second look.`)
      const { analysis, model } = await this.connect(run, project, history, events, options.readAgain, report)

      const kinds: StoryDocKind[] = options.includeInterview ? ['journey', 'case', 'interview'] : ['journey', 'case']
      let written = 0
      report({ stage: 'write', done: 0, total: kinds.length })
      const docs = await pool(run, kinds, async (kind) => {
        const doc = await this.write(run, kind, project, history, analysis, context, gaps)
        report({ stage: 'write', done: ++written, total: kinds.length })
        return { kind, markdown: doc.markdown, model: doc.model }
      })

      let checked: { docs: { kind: StoryDocKind; markdown: string }[]; checks: StoryCheck[] } | null = null
      try {
        checked = await this.check(run, docs, history, analysis, context, { project, gaps }, report)
      } catch (error) {
        // The documents are worth keeping even if they could not be checked. The story says so.
        if (signal.aborted || isAbort(error)) throw error
      }
      const id = randomUUID()
      const data: StoryData = {
        model: docs.find((d) => d.model)?.model ?? model, sessionIds: sessions.map((s) => s.id), offered: findCandidates(this.store, project, all).map((c) => c.sessionId), context,
        refs: history.requests.map((r) => r.ref), repeated: history.repeated, analysis, gaps, checks: checked?.checks ?? [], checkedAt: checked ? Date.now() : null,
      }
      this.store.saveStory(id, project.id, Date.now(), data, (checked?.docs ?? docs).map(({ kind, markdown }) => ({ kind, markdown })))
      return id
    })
  }

  private runner(signal: AbortSignal): Run {
    const inner = new AbortController()
    const both = AbortSignal.any([signal, inner.signal])
    return Object.assign((system: string, input: string) => this.ai.claude({ system, input, signal: both, onText: () => {} }), { stop: () => inner.abort() })
  }

  /** Step 1: every request is read in full, part by part. Nothing moves on until each one is accounted for. */
  private async read(run: Run, history: StoryHistory, again: boolean, report: (p: StoryProgress) => void) {
    const requests = new Map(history.requests.map((r) => [r.ref.n, r]))
    const chunks = toChunks(history.requests)
    let done = 0
    report({ stage: 'read', done, total: chunks.length })
    const readings = await pool(run, chunks, async (chunk) => {
      const key = StoryJobs.chunkKey(chunk)
      const known = again ? null : this.store.remembered(key)
      const reading: Reading = known ? JSON.parse(known) : await this.readChunk(run, chunk, history.requests, requests)
      if (!known) this.store.remember(key, JSON.stringify(reading))
      report({ stage: 'read', done: ++done, total: chunks.length })
      return reading
    })
    const covered = new Set(readings.flatMap((r) => r.covered))
    return { events: orderEvents(readings.flatMap((r) => r.events), requests), unread: [...requests.keys()].filter((n) => !covered.has(n)) }
  }

  private async readChunk(run: Run, chunk: Chunk, all: StoryRequest[], requests: ReadonlyMap<number, StoryRequest>): Promise<Reading> {
    const ask = (part: Chunk) => {
      const others = outline(all, new Set(part.refs))
      return askJson(run, EVENTS_SYSTEM, `${others ? `<outline_of_the_rest>\n${others}\n</outline_of_the_rest>\n\n` : ''}<history>\n${part.text}\n</history>\n\nNote the events in requests ${part.refs.map((n) => `#${n}`).join(', ')}.`, (reply) => readEvents(reply, part.refs, requests))
    }
    const attempt = async (part: Chunk): Promise<Reading> => {
      try {
        return (await ask(part)).value
      } catch (error) {
        // A reply that keeps breaking off is usually too long. Two halves are easier than one whole.
        if (isAbort(error) || part.refs.length < 2 || !(error instanceof SyntaxError || /JSON/.test(String(error)))) throw error
        const half = Math.ceil(part.refs.length / 2)
        const [a, b] = [part.refs.slice(0, half), part.refs.slice(half)].map((refs) => ({ refs, text: refs.map((n) => requests.get(n)!.text).join('\n\n') }))
        return merge(await attempt(a!), await attempt(b!))
      }
    }
    const merge = (a: Reading, b: Reading): Reading => ({ events: [...a.events, ...b.events], covered: [...new Set([...a.covered, ...b.covered])] })
    const first = await attempt(chunk)
    const missed = chunk.refs.filter((n) => !first.covered.includes(n))
    if (!missed.length) return first
    return merge(first, await attempt({ refs: missed, text: missed.map((n) => requests.get(n)!.text).join('\n\n') }))
  }

  /** Step 2: events from every session are grouped into milestones, and features are followed across them. */
  private async connect(run: Run, project: ProjectSummary, history: StoryHistory, events: ReturnType<typeof orderEvents>, again: boolean, report: (p: StoryProgress) => void): Promise<{ analysis: StoryAnalysis; model: string | null }> {
    const batches: (typeof events)[] = []
    let size = Infinity
    for (const event of events) {
      const length = eventLine(event).length + 2
      if (size + length > CONNECT_LIMIT) {
        batches.push([])
        size = 0
      }
      batches.at(-1)!.push(event)
      size += length
    }
    if (!batches.length) throw new Error('Claude found nothing in these sessions that tells how the project was built.')
    const known = new Set(history.requests.map((r) => r.ref.n))
    let model: string | null = null
    const parts: Omit<StoryAnalysis, 'events'>[] = []
    for (const [index, batch] of batches.entries()) {
      report({ stage: 'connect', done: index, total: batches.length })
      const earlier = parts.flatMap((p) => p.milestones.map((m) => `- ${m.title}: ${m.summary}`)).join('\n')
      const input = [this.facts(project, history), batches.length > 1 && `This is part ${index + 1} of ${batches.length} of the events.`, earlier && `<earlier_milestones>\n${earlier}\n</earlier_milestones>`, `<events>\n${batch.map(eventLine).join('\n\n')}\n</events>`].filter(Boolean).join('\n\n')
      const key = fingerprint(CONNECT_SYSTEM, input)
      const saved = again ? null : this.store.remembered(key)
      const reply = saved ? { value: JSON.parse(saved), model: null } : await askJson(run, CONNECT_SYSTEM, input, (r) => readConnections(r, batch, known))
      if (!saved) this.store.remember(key, JSON.stringify(reply.value))
      model ??= reply.model
      parts.push(reply.value)
    }
    report({ stage: 'connect', done: batches.length, total: batches.length })
    return { analysis: joinAnalyses(parts, events), model }
  }

  private facts(project: ProjectSummary, history: StoryHistory): string {
    const refs = history.requests.map((r) => r.ref)
    // The history is read in parts that do not line up with sessions, so the exact split is spelled out.
    const sessions = new Map<string, StoryRequest['ref'][]>()
    for (const ref of refs) sessions.set(ref.sessionId, [...(sessions.get(ref.sessionId) ?? []), ref])
    const list = [...sessions.values()].map((own, i) => `${i + 1}. "${redact(own[0]!.sessionTitle)}", started ${stamp(own[0]!.ts)}, requests ${citationList(own.map((r) => r.n))}`)
    return `Project folder name: ${project.name}\nFirst request: ${stamp(refs[0]!.ts)}\nLast request: ${stamp(refs.at(-1)!.ts)}\nRequests: ${refs.length}\nSessions: ${list.length}\n${list.join('\n')}`
  }

  private material(project: ProjectSummary, history: StoryHistory, analysis: StoryAnalysis, context: string, gaps: string[]): string {
    return [
      `<facts>\n${this.facts(project, history)}\n</facts>`,
      context && `<added_by_the_person>\n${context}\n</added_by_the_person>\nThe person wrote this themselves. It is true. Use it where it helps, without a reference.`,
      gaps.length && `<missing_from_the_history>\n${gaps.map((g) => `- ${g}`).join('\n')}\n</missing_from_the_history>`,
      `<analysis>\n${analysisText(analysis)}\n</analysis>`,
    ].filter(Boolean).join('\n\n')
  }

  /** Step 3: each document is written from the analysis. */
  private async write(run: Run, kind: StoryDocKind, project: ProjectSummary, history: StoryHistory, analysis: StoryAnalysis, context: string, gaps: string[]) {
    const known = new Set(history.requests.map((r) => r.ref.n))
    const { system, task } = WRITERS[kind]
    const input = `${this.material(project, history, analysis, context, gaps)}\n\n${task}`
    const first = await run(system, input)
    let markdown = tidyDocument(first.text, known)
    const length = countWords(markdown)
    if (kind === 'case' && length > 1_180) {
      const shorter = await run(system, `${input}\n\n<draft>\n${markdown}\n</draft>\n\nThis draft is ${length} words. Cut it to between 800 and 1,050 by dropping the least important points, not by squeezing every sentence. Reply with the whole document.`)
      const next = tidyDocument(shorter.text, known)
      if (countWords(next) > 350 && countWords(next) < length) markdown = next
    }
    return { markdown, model: first.model }
  }

  /** Step 4: every section is compared with the requests it cites. Clear mistakes are corrected, doubtful ones are flagged. */
  private async check(run: Run, docs: { kind: StoryDocKind; markdown: string }[], history: StoryHistory, analysis: StoryAnalysis, context: string, about: { project: ProjectSummary; gaps: string[] }, report?: (p: StoryProgress) => void) {
    const known = new Set(history.requests.map((r) => r.ref.n))
    const sizes = new Map(history.requests.map((r) => [r.ref.n, r.text.length]))
    const corpus = plainText([...history.requests.map((r) => r.text), context].join('\n'))
    const groups = docs.flatMap((d) => groupSections(sectionsOf(d.kind, d.markdown), (n) => sizes.get(n) ?? 0, SOURCE_LIMIT))
    const notes = analysisText(analysis)
    let done = 0
    report?.({ stage: 'check', done, total: groups.length })
    const results = await pool(run, groups, async (group) => {
      const refs = new Set(group.flatMap((s) => s.refs))
      const doubtful = group.flatMap((s) => unknownQuotes(s.text, corpus))
      const claims = group.flatMap((s) => claimedWork(s.text))
      const input = [
        `<facts>\n${this.facts(about.project, history)}\n</facts>`,
        context && `<added_by_the_person>\n${context}\n</added_by_the_person>`,
        about.gaps.length && `<missing_from_the_history>\n${about.gaps.map((g) => `- ${g}`).join('\n')}\n</missing_from_the_history>`,
        `<analysis>\n${notes}\n</analysis>`,
        `<sources>\n${sourceText(history.requests, refs, SOURCE_LIMIT)}\n</sources>`,
        `<document>\n${group.map((s, i) => `<section number="${i + 1}">\n${s.text}\n</section>`).join('\n')}\n</document>`,
        doubtful.length && `These quotations are not in the history word for word. Report each one and, in the fix, put it in plain words without quotation marks:\n${doubtful.map((q) => `- ${q}`).join('\n')}`,
        claims.length && `These sentences say that I did hands-on work. Look each one up. Where Claude did it, report it and fix who did what:\n${claims.map((c) => `- ${c}`).join('\n')}`,
        'Check the document.',
      ].filter(Boolean).join('\n\n')
      const { value } = await askJson(run, CHECK_SYSTEM, input, (reply) => {
        if (!Array.isArray(reply.issues)) throw new Error('The JSON has no "issues" list.')
        return applyIssues(group, reply, known)
      })
      report?.({ stage: 'check', done: ++done, total: groups.length })
      return value
    })
    const sections: DocSection[] = results.flatMap((r) => r.sections)
    const checks = results.flatMap((r) => r.checks)
    for (const section of sections) {
      for (const quote of unknownQuotes(section.text, corpus)) {
        if (!checks.some((c) => c.status === 'open' && c.text.includes(quote))) checks.push({ id: randomUUID(), doc: section.doc, status: 'open', text: quote, problem: 'This is in quotation marks, but those exact words are not in the history.' })
      }
    }
    return { docs: docs.map((d) => ({ kind: d.kind, markdown: joinSections(sections.filter((s) => s.doc === d.kind).sort((a, b) => a.index - b.index).map((s) => s.text)) })), checks }
  }

  /* ------------------------------------------------------------ reading */

  story(project: ProjectSummary, all: ProjectSummary[], id?: string): Story | null {
    const rows = this.store.storyRows(project.id)
    const row = id ? rows.find((r) => r.id === id) : rows[0]
    if (!row) return null
    const { data } = row
    const docs = this.store.storyDocs(row.id)
    const included = new Set([...data.refs.map((r) => `${r.sessionId}:${r.entryId}`), ...data.repeated])
    const seen = new Set(data.refs.map((r) => r.entryId))
    const sessions = all.flatMap((p) => p.sessions)
    const newRequests = sessions.filter((s) => data.sessionIds.includes(s.id)).reduce((n, s) => n + this.store.entries(s.id).filter((e) => e.counted && !included.has(`${s.id}:${e.id}`) && !seen.has(e.id)).length, 0)
    const offered = new Set(data.offered)
    return {
      id: row.id, projectId: project.id, createdAt: row.createdAt, model: data.model, sessionIds: data.sessionIds, context: data.context, refs: data.refs, analysis: data.analysis, gaps: data.gaps, checkedAt: data.checkedAt,
      // A flagged sentence that has been edited away needs no more attention.
      checks: data.checks.filter((c) => c.status === 'fixed' || docs.some((d) => d.kind === c.doc && d.markdown.includes(c.text))),
      docs: docs.map((d) => {
        const own = new Set(splitSections(d.written).map((s) => s.text))
        return { kind: d.kind, markdown: d.markdown, editedAt: d.editedAt, editedSections: splitSections(d.markdown).filter((s) => !own.has(s.text)).map((s) => s.heading ?? ''), canUndo: d.revisions > 0 }
      }),
      versions: rows.map((r) => ({ id: r.id, createdAt: r.createdAt, edited: r.edited, sessionCount: r.data.sessionIds.length })),
      newRequests, newSessions: project.sessions.filter((s) => !offered.has(s.id)).length,
    }
  }

  sources(storyId: string, refs: number[]): StorySource[] {
    const row = this.require(storyId)
    const wanted = new Set(refs)
    const chosen = row.data.refs.filter((r) => wanted.has(r.n))
    const entries = new Map([...new Set(chosen.map((r) => r.sessionId))].map((id) => [id, new Map(this.store.entries(id).map((e) => [e.id, e]))]))
    return chosen.map((ref) => ({ ref, entry: entries.get(ref.sessionId)?.get(ref.entryId) ?? null }))
  }

  private require(storyId: string) {
    const row = this.store.storyRow(storyId)
    if (!row) throw new Error('That story is not in Buildlog any more.')
    return row
  }

  /* ------------------------------------------------------------ editing */

  /** Replaces one section, or removes it when `after` is empty. An index past the end adds one. */
  saveSection(storyId: string, kind: StoryDocKind, index: number, before: string, after: string): void {
    this.require(storyId)
    const doc = this.store.storyDocs(storyId).find((d) => d.kind === kind)
    if (!doc) throw new Error('That document has not been written yet.')
    const sections = splitSections(doc.markdown).map((s) => s.text)
    if ((sections[index] ?? '') !== before.trim()) throw new Error('This section changed while you were editing. Copy your text, then open it again.')
    if (after.trim() === before.trim()) return
    sections[index] = after.trim()
    if (!sections.some((s) => s?.trim())) throw new Error('A document needs at least one section.')
    this.store.saveStoryDoc(storyId, kind, joinSections(sections), doc.written, Date.now())
  }

  private history(project: ProjectSummary, all: ProjectSummary[], data: StoryData): StoryHistory {
    const sessions = all.flatMap((p) => p.sessions).filter((s) => data.sessionIds.includes(s.id))
    const fresh = buildHistory(this.store, sessions)
    // Sessions may have grown since. Keep the numbers this story already uses.
    const byEntry = new Map(fresh.requests.map((r) => [r.ref.entryId, r]))
    const requests = data.refs.flatMap((ref) => {
      const request = byEntry.get(ref.entryId)
      return request ? [{ ...request, ref, text: request.text.replace(/^<request number="\d+"/, `<request number="${ref.n}"`) }] : []
    })
    if (!requests.length) throw new Error(`The sessions behind this story are not in Buildlog any more. ${project.name} needs a new story.`)
    return { ...fresh, requests }
  }

  rewriteSection(project: ProjectSummary, all: ProjectSummary[], storyId: string, kind: StoryDocKind, index: number, instruction: string, jobId: string): Promise<void> {
    return this.ai.job(jobId, async (signal) => {
      const run = this.runner(signal)
      const { data } = this.require(storyId)
      const current = () => this.store.storyDocs(storyId).find((d) => d.kind === kind)
      const doc = current()
      const before = doc && splitSections(doc.markdown)[index]
      if (!doc || !before) throw new Error('That section is not in the document any more.')
      const history = this.history(project, all, data)
      const known = new Set(data.refs.map((r) => r.n))
      const refs = sectionsOf(kind, before.text)[0]?.refs ?? []
      const input = [
        this.material(project, history, data.analysis, data.context, data.gaps),
        refs.length && `<original_requests>\n${sourceText(history.requests, refs, SOURCE_LIMIT)}\n</original_requests>`,
        `<document>\n${doc.markdown.trim()}\n</document>`, `<section_to_rewrite>\n${before.text}\n</section_to_rewrite>`,
        instruction.trim() ? `<instruction_from_the_person>\n${redact(instruction.trim())}\n</instruction_from_the_person>` : 'The person wants a better version of this section.',
      ].filter(Boolean).join('\n\n')
      const reply = await run(SECTION_SYSTEM, input)
      const sections = splitSections(tidyDocument(reply.text, known))
      // Only the section that was asked for, even if more came back.
      let text = (sections.find((s) => s.heading === before.heading) ?? sections.find((s) => (s.heading === null) === (before.heading === null)) ?? sections[0])?.text
      if (!text) throw new Error('Claude sent back an empty section. Nothing was changed.')
      let checks: StoryCheck[] = []
      const context = [data.context, instruction, doc.editedAt ? `The person has edited this document by hand. Facts in their version of the section are true:\n${before.text}` : ''].filter(Boolean).join('\n\n')
      try {
        const checked = await this.check(run, [{ kind, markdown: text }], history, data.analysis, context, { project, gaps: data.gaps })
        text = checked.docs[0]!.markdown.trim() || text
        checks = checked.checks
      } catch (error) {
        if (signal.aborted || isAbort(error)) throw error
        checks = [{ id: randomUUID(), doc: kind, status: 'open', text: text.split('\n')[0]!, problem: 'This section was rewritten but could not be checked against the history.' }]
      }
      const latest = current()
      const list = latest ? splitSections(latest.markdown).map((s) => s.text) : []
      if (!latest || list[index] !== before.text) throw new Error('You changed this section while Claude was writing, so your version was kept.')
      list[index] = text
      this.store.saveStoryDoc(storyId, kind, joinSections(list), `${latest.written.trim()}\n\n${text}\n`, latest.editedAt)
      if (checks.length) this.store.updateStory(storyId, (d) => ({ ...d, checks: [...d.checks, ...checks] }))
      return text
    })
  }

  /** For stories that were made without interview notes. Uses the analysis that is already there. */
  writeInterview(project: ProjectSummary, all: ProjectSummary[], storyId: string, jobId: string): Promise<void> {
    return this.ai.job(jobId, async (signal) => {
      const run = this.runner(signal)
      const { data } = this.require(storyId)
      const history = this.history(project, all, data)
      const doc = await this.write(run, 'interview', project, history, data.analysis, data.context, data.gaps)
      const { docs, checks } = await this.check(run, [{ kind: 'interview', markdown: doc.markdown }], history, data.analysis, data.context, { project, gaps: data.gaps })
      const markdown = docs[0]!.markdown
      this.store.saveStoryDoc(storyId, 'interview', markdown, markdown, null)
      this.store.updateStory(storyId, (d) => ({ ...d, checks: [...d.checks.filter((c) => c.doc !== 'interview'), ...checks] }))
      return markdown
    })
  }

  dismissCheck(storyId: string, checkId: string): void {
    this.store.updateStory(storyId, (d) => ({ ...d, checks: d.checks.filter((c) => c.id !== checkId) }))
  }
}
