import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { NO_PROJECT, type EntrySummary, type ProjectSummary, type SessionSummary, type StoryCandidate, type StoryRef } from '@shared/types'
import type { Store } from '../db'
import { redactWithCount } from '@shared/redact'
import { clip } from '../transcript/text'

/** About 30,000 tokens. Small enough that Claude notes every request, large enough to see how they connect. */
export const CHUNK_LIMIT = 115_000

const two = (n: number) => String(n).padStart(2, '0')
export const stamp = (ts: number) => {
  const d = new Date(ts)
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`
}
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const day = (ts: number) => new Date(ts).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })

/* ------------------------------------------------------------- which sessions */

/** A fork starts with the same first request as its original, so the original has to win the tie. */
export const oldestFirst = (a: SessionSummary, b: SessionSummary) => a.startedAt - b.startedAt || Number(!!a.forkedFrom) - Number(!!b.forkedFrom)

/** Sessions filed under the project, plus ones from elsewhere that clearly touched it. Only the first kind is ticked. */
export function findCandidates(store: Store, project: ProjectSummary, all: ProjectSummary[]): StoryCandidate[] {
  const loose = project.id === NO_PROJECT
  const touching = new Map(loose ? [] : store.sessionsTouching(project.id).map((t) => [t.session, t.files]))
  const found: { session: SessionSummary; relation: StoryCandidate['relation']; reason: string | null }[] = project.sessions.map((session) => ({ session, relation: 'project', reason: null }))
  for (const other of loose ? [] : all) {
    if (other.id === project.id) continue
    const inside = other.id.startsWith(`${project.id}/`) || other.id.startsWith(`${project.id}\\`)
    for (const session of other.sessions) {
      const files = touching.get(session.id)
      if (inside) found.push({ session, relation: 'related', reason: `Ran in ${other.id.slice(project.id.length + 1)}, a folder inside this project` })
      else if (files) found.push({ session, relation: 'related', reason: `Changed ${plural(files, 'file')} in this project from ${other.name === NO_PROJECT ? 'another folder' : other.name}` })
    }
  }
  found.sort((a, b) => oldestFirst(a.session, b.session))
  const seen = new Set<string>()
  return found.map(({ session, relation, reason }) => {
    const entries = counted(store, session)
    const repeated = entries.filter((e) => seen.has(e.id)).length
    if (relation === 'project') for (const e of entries) seen.add(e.id)
    return {
      sessionId: session.id, title: session.title, projectName: session.projectName, startedAt: session.startedAt, updatedAt: session.updatedAt, requests: entries.length, repeated, relation, reason,
      live: session.syncState === 'live', archived: session.syncState === 'archived', selected: relation === 'project' && !loose && entries.length > 0,
    }
  })
}

const counted = (store: Store, session: SessionSummary) => store.entries(session.id, session.syncState === 'live').filter((e) => e.counted)

/** Claude Code keeps a separate list of everything typed. It outlives the transcripts, so it shows which ones are gone. */
export function findLostSessions(roots: string[], project: ProjectSummary, known: ReadonlySet<string>): { count: number; first: number; last: number } | null {
  const lost = new Map<string, number[]>()
  for (const root of roots) {
    let text = ''
    try {
      text = readFileSync(join(root, 'history.jsonl'), 'utf8')
    } catch {
      continue
    }
    for (const line of text.split('\n')) {
      if (!line.includes('"sessionId"')) continue
      try {
        const { project: folder, sessionId, timestamp, display } = JSON.parse(line)
        if (folder !== project.path || typeof sessionId !== 'string' || typeof timestamp !== 'number' || known.has(sessionId)) continue
        // Typing "/exit" into an empty window is not a lost conversation.
        if (typeof display !== 'string' || !display.trim() || /^\/\S+\s*$/.test(display)) continue
        lost.set(sessionId, [...(lost.get(sessionId) ?? []), timestamp])
      } catch { /* a half-written line */ }
    }
  }
  const times = [...lost.values()].flat()
  return lost.size ? { count: lost.size, first: Math.min(...times), last: Math.max(...times) } : null
}

/** What the history cannot show, in plain words. */
export function findGaps(store: Store, sessions: SessionSummary[], all: ProjectSummary[], lost: ReturnType<typeof findLostSessions>): string[] {
  // A session you deleted is left out on purpose. It is not a gap.
  const known = new Set([...all.flatMap((p) => p.sessions).map((s) => s.id), ...store.deletedSessions()])
  const gaps: string[] = []
  if (lost) gaps.push(`${plural(lost.count, 'earlier session')} from this project ${lost.count === 1 ? 'is' : 'are'} missing. Claude Code’s prompt list mentions ${lost.count === 1 ? 'it' : 'them'} (${day(lost.first)}${day(lost.first) === day(lost.last) ? '' : ` to ${day(lost.last)}`}), but the transcript${lost.count === 1 ? ' is' : 's are'} gone.`)
  for (const s of sessions) {
    if (s.forkedFrom && !known.has(s.forkedFrom)) gaps.push(`“${s.title}” continues a session that is not on this computer any more.`)
    if (s.skippedLines) gaps.push(`${plural(s.skippedLines, 'line')} of “${s.title}” could not be read.`)
    if (s.syncError) gaps.push(`“${s.title}” did not sync fully: ${s.syncError}`)
  }
  const images = sessions.reduce((n, s) => n + counted(store, s).reduce((m, e) => m + e.imageCount, 0), 0)
  if (images) gaps.push(`${plural(images, 'image')} you sent ${images === 1 ? 'is' : 'are'} not included. Claude reads only what was written about ${images === 1 ? 'it' : 'them'}.`)
  return gaps
}

/* ------------------------------------------------------------- the history */

export interface StoryRequest {
  ref: StoryRef
  entry: EntrySummary
  /** Everything said and done for this request, with secrets removed. Nothing is cut from the conversation itself. */
  text: string
}

export interface StoryHistory {
  requests: StoryRequest[]
  /** Entries left out because the same request is already included from another session. */
  repeated: string[]
  redactions: number
  characters: number
}

/** Every chosen session on one clock, each request once. */
export function buildHistory(store: Store, sessions: SessionSummary[]): StoryHistory {
  const rows = sessions.flatMap((session) => store.entries(session.id, session.syncState === 'live').map((entry) => ({ session, entry })))
  rows.sort((a, b) => a.entry.ts - b.entry.ts || oldestFirst(a.session, b.session) || a.entry.seq - b.entry.seq)

  // A fork starts with a copy of everything before it. Keep whichever copy holds more of Claude's reply.
  const best = new Map<string, { session: string; size: number }>()
  for (const { session, entry } of rows) {
    const size = store.narrative(session.id, entry.id).length
    const known = best.get(entry.id)
    if (!known || size > known.size) best.set(entry.id, { session: session.id, size })
  }
  const requests: StoryRequest[] = []
  const repeated: string[] = []
  let shell: string[] = []
  let redactions = 0
  for (const { session, entry } of rows) {
    if (best.get(entry.id)!.session !== session.id) {
      if (entry.counted) repeated.push(`${session.id}:${entry.id}`)
      continue
    }
    if (!entry.counted) {
      if (entry.kind === 'shell') shell.push(clip(entry.prompt.replace(/\s+/g, ' '), 300))
      continue
    }
    const n = requests.length + 1
    const detail = store.entry(session.id, entry.id)
    const safe = redactWithCount(describe(n, session, entry, detail, store.narrative(session.id, entry.id), shell))
    redactions += safe.count + (safe.text.match(/\[redacted/g)?.length ?? 0)
    shell = []
    requests.push({ entry, text: safe.text, ref: { n, sessionId: session.id, entryId: entry.id, sessionTitle: session.title, seq: entry.seq, ts: entry.ts, prompt: clip((detail?.prompt ?? entry.prompt).replace(/\s+/g, ' ').trim(), 280) } })
  }
  return { requests, repeated, redactions, characters: requests.reduce((sum, r) => sum + r.text.length, 0) }
}

const SHOWN_FILES = 40
const SHOWN_COMMANDS = 40

function describe(n: number, session: SessionSummary, entry: EntrySummary, detail: ReturnType<Store['entry']>, narrative: string, shell: string[]): string {
  const out = [`<request number="${n}" time="${stamp(entry.ts)}" session="${session.title.replace(/"/g, "'")}" status="${entry.status}"${entry.rewound ? ' later_undone_by_the_person="true"' : ''}>`]
  if (shell.length) out.push('<commands_the_person_ran_before_this>', ...shell.map((s) => `- ${s}`), '</commands_the_person_ran_before_this>')
  out.push('<person>', detail?.prompt.trim() || '(sent an image without text)', '</person>')
  if (entry.imageCount) out.push(`(${plural(entry.imageCount, 'image')} attached, not shown)`)
  if (narrative.trim()) out.push('<claude>', narrative.trim(), '</claude>')
  else if (entry.summary) out.push(`<claude_did>${entry.summary}</claude_did>`)
  if (detail?.decisions.length) {
    out.push('<choices_the_person_made>')
    for (const d of detail.decisions) {
      out.push(`- ${d.question}`)
      if (d.options?.length) out.push(...d.options.map((o) => `  offered: ${o}`))
      out.push(`  answer: ${d.answer}`)
    }
    out.push('</choices_the_person_made>')
  }
  if (detail?.files.length) {
    const files = new Map<string, { kind: string; adds: number; dels: number; inferred: boolean; note: string | null }>()
    for (const f of detail.files) {
      const known = files.get(f.displayPath)
      files.set(f.displayPath, { kind: known?.kind === 'created' ? 'created' : f.kind, adds: (known?.adds ?? 0) + (f.additions ?? 0), dels: (known?.dels ?? 0) + (f.deletions ?? 0), inferred: f.evidence === 'inferred' && (known?.inferred ?? true), note: f.note ?? known?.note ?? null })
    }
    const list = [...files]
    out.push('<files_claude_changed>', ...list.slice(0, SHOWN_FILES).map(([path, f]) => `- ${f.kind} ${path} (+${f.adds} -${f.dels})${f.inferred ? ' [inferred from a command]' : ''}${f.note ? ` ${clip(f.note, 160)}` : ''}`))
    if (list.length > SHOWN_FILES) out.push(`- and ${list.length - SHOWN_FILES} more files`)
    out.push('</files_claude_changed>')
  }
  // Problems and proof matter most, so they are listed first when there is not room for all.
  const commands = detail?.activities.filter((a) => !a.routine) ?? []
  const telling = commands.filter((a) => a.outcome !== 'ok' || ['test', 'build', 'check', 'deploy'].includes(a.kind))
  const shown = new Set([...telling, ...commands].slice(0, SHOWN_COMMANDS))
  if (shown.size) {
    out.push('<recorded_results>', ...commands.filter((a) => shown.has(a)).map((a) => `- [${a.outcome}${a.resolvedBy ? ', a later try worked' : ''}] ${clip((a.description ?? a.title).replace(/\s+/g, ' '), 180)}${a.result ? ` => ${a.result}` : ''}`))
    if (commands.length > shown.size) out.push(`- and ${commands.length - shown.size} more commands`)
    out.push('</recorded_results>')
  }
  out.push('</request>')
  return out.join('\n')
}

export interface Chunk {
  text: string
  refs: number[]
}

/** Splits the history between requests. A single request longer than the limit is continued in the next part, never cut short. */
export function toChunks(requests: StoryRequest[], limit = CHUNK_LIMIT): Chunk[] {
  const pieces = requests.flatMap(({ ref, text }) => {
    if (text.length <= limit) return [{ n: ref.n, text }]
    const total = Math.ceil(text.length / limit)
    return Array.from({ length: total }, (_, i) => {
      const body = text.slice(i * limit, (i + 1) * limit)
      return { n: ref.n, text: `${i ? `<request number="${ref.n}" continued="part ${i + 1} of ${total}">\n` : ''}${body}${i < total - 1 ? `\n(request ${ref.n} continues in the next part)\n</request>` : ''}` }
    })
  })
  const chunks: Chunk[] = []
  let current: Chunk = { text: '', refs: [] }
  for (const piece of pieces) {
    if (current.text && current.text.length + piece.text.length > limit) {
      chunks.push(current)
      current = { text: '', refs: [] }
    }
    current.text += `${current.text && '\n\n'}${piece.text}`
    if (!current.refs.includes(piece.n)) current.refs.push(piece.n)
  }
  if (current.text) chunks.push(current)
  return chunks
}

/** One line for each request outside the part being read, so Claude can tell what came before and after. */
export function outline(requests: StoryRequest[], except: ReadonlySet<number>, budget = 45_000): string {
  const others = requests.filter((r) => !except.has(r.ref.n))
  if (!others.length) return ''
  const room = Math.max(40, Math.min(200, Math.floor(budget / others.length) - 24))
  return others.map(({ ref }) => `#${ref.n} ${stamp(ref.ts).slice(0, 10)}: ${clip(ref.prompt, room)}`).join('\n')
}

/** Full requests for checking against. When they do not all fit, each is shortened and says so. */
export function sourceText(requests: StoryRequest[], refs: Iterable<number>, limit: number): string {
  const wanted = new Set(refs)
  const chosen = requests.filter((r) => wanted.has(r.ref.n))
  const total = chosen.reduce((sum, r) => sum + r.text.length, 0)
  if (total <= limit) return chosen.map((r) => r.text).join('\n\n')
  // Short requests keep everything. Only the longest give up room.
  let cap = limit
  for (let i = 0; i < 20; i++) {
    const used = chosen.reduce((sum, r) => sum + Math.min(r.text.length, cap), 0)
    if (used <= limit) break
    cap = Math.floor(cap * Math.max(0.5, limit / used))
  }
  return chosen.map(({ text }) => (text.length <= cap ? text : `${text.slice(0, cap * 0.5)}\n(shortened here: ${(text.length - cap).toLocaleString('en')} characters are not shown)\n${text.slice(-cap * 0.5)}`)).join('\n\n')
}

export const fingerprint = (...parts: string[]) => createHash('sha256').update(parts.join('\u0000')).digest('hex')
