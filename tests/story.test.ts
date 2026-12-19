import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { citedIn, countWords, joinSections, keepKnownCitations, splitSections, withoutCitations } from '../src/shared/sections'
import type { AiEvent, StoryOptions } from '../src/shared/types'
import { AiJobs } from '../src/main/ai/jobs'
import type { AskOptions } from '../src/main/ai/claude-cli'
import { Store } from '../src/main/db'
import { parseReply, readConnections, readEvents } from '../src/main/story/analyse'
import { applyIssues, claimedWork, mergeCitations, sectionsOf, tidyDocument, unknownQuotes } from '../src/main/story/check'
import { buildHistory, sourceText, toChunks } from '../src/main/story/collect'
import { storyJson, storyMarkdown } from '../src/main/story/export'
import { StoryJobs } from '../src/main/story/pipeline'
import { CASE_SYSTEM, CHECK_SYSTEM, CONNECT_SYSTEM, EVENTS_SYSTEM, INTERVIEW_SYSTEM, JOURNEY_SYSTEM, SECTION_SYSTEM } from '../src/main/story/prompts'
import { SyncEngine } from '../src/main/sync/engine'
import { POTLUCK, savePotluck } from './potluck'
import { append, FakeTranscript, tempDir } from './transcript'

let dir: string
let root: string
let store: Store
let engine: SyncEngine
let events: AiEvent[]
let calls: { system: string; input: string }[]
let reply: (options: AskOptions) => string | Promise<string>
let jobs: StoryJobs
let ai: AiJobs

/** Stands in for Claude. It notes every request it is given, so coverage can be checked. */
function scripted({ system, input }: AskOptions): string {
  if (system === EVENTS_SYSTEM) {
    const refs = /Note the events in requests (.+)\.$/.exec(input)![1]!.match(/\d+/g)!.map(Number)
    return JSON.stringify({ events: refs.map((n) => ({ title: `Event ${n}`, detail: 'It happened.', kind: 'request', by: 'you', basis: 'said', topic: 'Layout', quote: null, refs: [n] })), routine: [] })
  }
  if (system === CONNECT_SYSTEM) {
    const ids = [...input.matchAll(/^(E\d+) \[/gm)].map((m) => m[1])
    return JSON.stringify({ milestones: [{ title: 'All of it', summary: 'Everything.', events: ids }], arcs: [], decisions: [{ title: 'No accounts', by: 'you', reason: 'Friends would not sign up', alternatives: ['Email login'], support: 'judgement', basis: 'said', refs: [2] }], suggestions: [{ title: 'Accounts', response: 'rejected', reason: null, refs: [1, 2] }], struggles: [], lessons: [], unknowns: ['Who used it'] })
  }
  if (system === JOURNEY_SYSTEM) return '# Potluck\n\nA page for shared dinners [#1].\n\n## The idea\n\nI wanted fewer salads [#1]. I built the page myself [#1].\n\n## The layout\n\nThe overview felt cluttered [#6, #99].\n'
  if (system === CASE_SYSTEM) return '# Four salads\n\n## The problem\n\nNobody knew who was bringing what [#1].\n'
  if (system === INTERVIEW_SYSTEM) return '# Interview notes\n\n## Why did you build it?\n\n- Four salads at one dinner [#1].\n\n**Add yourself:** who has used it since.\n'
  if (system === CHECK_SYSTEM) return input.includes('I built the page myself') ? JSON.stringify({ issues: [{ section: 2, text: 'I built the page myself [#1].', problem: 'Claude built it.', fix: 'Claude built the page [#1].' }] }) : '{"issues":[]}'
  if (system === SECTION_SYSTEM) return '## The idea\n\nRewritten [#1].\n\n## The layout\n\nThis one was not asked for.\n'
  throw new Error('Unexpected prompt')
}

beforeEach(async () => {
  dir = tempDir()
  root = join(dir, '.claude')
  store = new Store(join(dir, 'test.db'))
  engine = new SyncEngine(store, { home: dir, env: {}, autoSync: false })
  events = []
  calls = []
  reply = scripted
  ai = new AiJobs(store, dir, (e) => events.push(e), async (options) => {
    calls.push({ system: options.system, input: options.input })
    if (options.signal.aborted) throw new DOMException('Cancelled', 'AbortError')
    return { text: await reply(options), model: 'test-model' }
  })
  jobs = new StoryJobs(store, ai, () => [root])
  savePotluck(root)
  await engine.scan()
})
afterEach(() => {
  engine.stop()
  store.close()
  rmSync(dir, { recursive: true, force: true })
})

const all = () => store.projects()
const project = () => all().find((p) => p.id === POTLUCK)!
const picked = () => jobs.setup(project(), all()).candidates.filter((c) => c.selected).map((c) => c.sessionId)
const options = (patch: Partial<StoryOptions> = {}): StoryOptions => ({ sessionIds: picked(), context: '', includeInterview: true, readAgain: false, ...patch })
const generate = async (patch: Partial<StoryOptions> = {}) => {
  await jobs.generate(project(), all(), options(patch), 'job')
  return jobs.story(project(), all())
}
const last = () => events.at(-1)!
const asked = (system: string) => calls.filter((c) => c.system === system)

describe('choosing sessions', () => {
  it('offers every session of the project, and others only as a suggestion', () => {
    const { candidates, gaps } = jobs.setup(project(), all())
    expect(candidates.filter((c) => c.selected).map((c) => c.title)).toHaveLength(6)
    expect(candidates.find((c) => c.title === 'Server disk check')).toMatchObject({ relation: 'related', selected: false, reason: 'Ran in server, a folder inside this project' })
    expect(candidates.some((c) => c.title === 'Tax spreadsheet')).toBe(false)
    expect(candidates.filter((c) => c.repeated > 0).map((c) => c.title)).toEqual(['First version of Potluck (fork)'])
    expect(gaps.join(' ')).toMatch(/1 earlier session from this project is missing/)
  })

  it('offers a session from elsewhere that changed files in the project', async () => {
    const t = new FakeTranscript('abababab-0000-4000-8000-000000000001', '/work/other', '2026-03-10T10:00:00Z')
    t.ask('Fix the title in the potluck app')
    t.write(`${POTLUCK}/index.html`, '<title>Potluck</title>\n')
    t.say('Done.')
    t.save(root)
    await engine.scan()
    expect(jobs.setup(project(), all()).candidates.find((c) => c.sessionId === t.sessionId)).toMatchObject({ selected: false, reason: 'Changed 1 file in this project from other' })
  })
})

describe('the history', () => {
  it('puts every session on one clock and counts forked requests once', () => {
    const { requests, repeated } = buildHistory(store, project().sessions)
    expect(requests).toHaveLength(16)
    expect(repeated).toHaveLength(4)
    expect(requests.map((r) => r.ref.n)).toEqual(requests.map((_, i) => i + 1))
    expect(requests.map((r) => r.ref.ts)).toEqual([...requests.map((r) => r.ref.ts)].sort((a, b) => a - b))
    expect(requests[0]!.text).toContain('four salads')
    expect(requests[0]!.ref.sessionTitle).toBe('First version of Potluck')
  })

  it('keeps the options that were turned down', () => {
    const { requests } = buildHistory(store, project().sessions)
    const choice = requests.find((r) => r.text.includes('feels cluttered'))!.text
    expect(choice).toContain('offered: Tabs: One panel at a time')
    expect(choice).toContain('offered: Collapsible panels')
    expect(choice).toContain('answer: One list')
  })

  it('splits without losing a single character, even inside one huge request', async () => {
    const t = new FakeTranscript('cdcdcdcd-0000-4000-8000-000000000001', '/work/big', '2026-04-01T10:00:00Z')
    const long = Array.from({ length: 4_000 }, (_, i) => `word${i}`).join(' ')
    t.ask(long)
    t.say('Read.')
    for (let i = 0; i < 30; i++) {
      t.ask(`Request number ${i}`)
      t.say(`Reply ${i} `.repeat(60))
    }
    t.save(root)
    await engine.scan()
    const { requests } = buildHistory(store, all().find((p) => p.id === '/work/big')!.sessions)
    const chunks = toChunks(requests, 9_000)
    const text = chunks.map((c) => c.text).join('\n')
    expect(chunks.length).toBeGreaterThan(4)
    expect(new Set(chunks.flatMap((c) => c.refs)).size).toBe(31)
    for (const i of [0, 1, 1_999, 3_999]) expect(text).toContain(`word${i}`)
    expect(chunks.every((c) => c.text.length < 9_400)).toBe(true)
    // The first parts stay the same when more is added later, so they are not read twice.
    expect(toChunks(requests.slice(0, 20), 9_000)[2]!.text).toBe(chunks[2]!.text)
  })

  it('says so when a source had to be shortened', () => {
    const { requests } = buildHistory(store, project().sessions)
    expect(sourceText(requests, [1, 2, 3], 1e6)).not.toContain('shortened here')
    const short = sourceText(requests, requests.map((r) => r.ref.n), 4_000)
    expect(short).toContain('shortened here')
    expect(short.length).toBeLessThan(6_500)
  })
})

describe('generating', () => {
  it('writes, checks and stores all documents', async () => {
    const story = (await generate())!
    expect(last()).toMatchObject({ type: 'done' })
    expect(story.docs.map((d) => d.kind).sort()).toEqual(['case', 'interview', 'journey'])
    const journey = story.docs.find((d) => d.kind === 'journey')!
    expect(journey.markdown).toContain('Claude built the page [#1].')
    expect(journey.markdown).not.toContain('I built the page myself')
    expect(journey.markdown).toContain('cluttered [#6].')
    expect(story.checks).toMatchObject([{ doc: 'journey', status: 'fixed' }])
    expect(story.checkedAt).not.toBeNull()
    expect(story.refs).toHaveLength(16)
    expect(story.newRequests + story.newSessions).toBe(0)
    const stages = events.flatMap((e) => (e.type === 'progress' ? [e.progress.stage] : []))
    expect([...new Set(stages)]).toEqual(['read', 'connect', 'write', 'check'])
  })

  it('asks again about requests that were skipped, and admits it when that fails', async () => {
    reply = (o) => {
      if (o.system !== EVENTS_SYSTEM) return scripted(o)
      const value = JSON.parse(scripted(o))
      value.events = value.events.filter((e: any) => e.refs[0] !== 7)
      return value.events.length ? JSON.stringify(value) : '{"events":[],"routine":[]}'
    }
    const story = (await generate())!
    expect(asked(EVENTS_SYSTEM)).toHaveLength(2)
    expect(asked(EVENTS_SYSTEM)[1]!.input).toMatch(/Note the events in requests #7\.$/)
    expect(story.gaps.join(' ')).toContain('do not mention request #7')
  })

  it('explains a broken reply once, then gives up with a clear error and keeps what was read', async () => {
    let broken = true
    reply = (o) => (o.system === CONNECT_SYSTEM && broken ? 'Sorry, here is some text' : scripted(o))
    expect(await generate()).toBeNull()
    expect(last()).toMatchObject({ type: 'error' })
    expect(asked(CONNECT_SYSTEM)).toHaveLength(2)
    broken = false
    calls = []
    expect(await generate()).not.toBeNull()
    expect(asked(EVENTS_SYSTEM)).toHaveLength(0)
    calls = []
    await generate({ readAgain: true })
    expect(asked(EVENTS_SYSTEM)).toHaveLength(1)
  })

  it('keeps the documents when the check cannot finish', async () => {
    reply = (o) => {
      if (o.system === CHECK_SYSTEM) throw new Error('Usage limit reached')
      return scripted(o)
    }
    const story = (await generate())!
    expect(story.docs).toHaveLength(3)
    expect(story.checkedAt).toBeNull()
  })

  it('stores nothing when stopped', async () => {
    reply = (o) => {
      if (o.system === CONNECT_SYSTEM) ai.cancel('job')
      return scripted(o)
    }
    expect(await generate()).toBeNull()
    expect(last()).toMatchObject({ type: 'cancelled' })
  })

  it('leaves out sessions that were not picked and passes on what you add', async () => {
    const ids = project().sessions.filter((s) => s.title === 'Drag and drop').map((s) => s.id)
    const story = (await generate({ sessionIds: ids, context: 'Eight friends used it twice.', includeInterview: false }))!
    expect(story.refs.map((r) => r.sessionTitle)).toEqual(['Drag and drop', 'Drag and drop', 'Drag and drop'])
    expect(calls.map((c) => c.input).join('')).not.toContain('four salads')
    expect(asked(JOURNEY_SYSTEM)[0]!.input).toContain('Eight friends used it twice.')
    expect(story.docs).toHaveLength(2)
    // Next time, the same sessions are ticked.
    expect(picked()).toEqual(ids)
  })

  it('counts new work without touching the story', async () => {
    const before = (await generate())!
    const t = new FakeTranscript('55555555-0000-4000-8000-000000000005', POTLUCK, '2026-03-20T10:00:00Z')
    t.ask('Now build the reminder text')
    t.say('Built.')
    append(join(root, 'projects', '-work-potluck', `${t.sessionId}.jsonl`), t.records.map((r, i) => ({ ...r, uuid: `later-${i}` })))
    const u = new FakeTranscript('bcbcbcbc-0000-4000-8000-000000000001', POTLUCK, '2026-03-21T10:00:00Z')
    u.ask('A new session')
    u.say('Hello.')
    u.save(root)
    await engine.scan()
    const after = jobs.story(project(), all())!
    expect(after).toMatchObject({ newRequests: 1, newSessions: 1 })
    expect(after.docs).toEqual(before.docs)
  })
})

describe('editing', () => {
  const doc = (kind = 'journey') => jobs.story(project(), all())!.docs.find((d) => d.kind === kind)!
  it('saves, marks and undoes your own changes', async () => {
    const story = (await generate())!
    const before = splitSections(doc().markdown)[1]!
    jobs.saveSection(story.id, 'journey', 1, before.text, '## The idea\n\nIt was five salads.')
    expect(doc()).toMatchObject({ editedSections: ['The idea'], canUndo: true })
    expect(() => jobs.saveSection(story.id, 'journey', 1, before.text, 'late')).toThrow(/changed while you were editing/)
    jobs.saveSection(story.id, 'journey', 2, splitSections(doc().markdown)[2]!.text, '')
    expect(splitSections(doc().markdown)).toHaveLength(2)
    store.undoStoryDoc(story.id, 'journey')
    store.undoStoryDoc(story.id, 'journey')
    expect(doc()).toMatchObject({ markdown: story.docs.find((d) => d.kind === 'journey')!.markdown, editedAt: null, canUndo: false })
  })

  it('rewrites only the section you asked for', async () => {
    const story = (await generate())!
    const sections = splitSections(doc().markdown)
    jobs.saveSection(story.id, 'journey', 2, sections[2]!.text, '## The layout\n\nMy own words.')
    await jobs.rewriteSection(project(), all(), story.id, 'journey', 1, 'Make it shorter', 'job')
    const now = splitSections(doc().markdown).map((s) => s.text)
    expect(now[0]).toBe(sections[0]!.text)
    expect(now[1]).toBe('## The idea\n\nRewritten [#1].')
    expect(now[2]).toBe('## The layout\n\nMy own words.')
    expect(doc().editedSections).toEqual(['The layout'])
    expect(asked(SECTION_SYSTEM)[0]!.input).toContain('Make it shorter')
  })

  it('never replaces a section that changed while Claude was writing', async () => {
    const story = (await generate())!
    reply = (o) => {
      if (o.system === SECTION_SYSTEM) jobs.saveSection(story.id, 'journey', 1, splitSections(doc().markdown)[1]!.text, '## The idea\n\nTyped meanwhile.')
      return scripted(o)
    }
    await jobs.rewriteSection(project(), all(), story.id, 'journey', 1, '', 'job')
    expect(last()).toMatchObject({ type: 'error', message: expect.stringContaining('your version was kept') })
    expect(doc().markdown).toContain('Typed meanwhile.')
  })

  it('keeps an edited version when a new story is written', async () => {
    const first = (await generate())!
    jobs.saveSection(first.id, 'case', 1, splitSections(doc('case').markdown)[1]!.text, '## The problem\n\nMine.')
    const second = (await generate())!
    expect(second.id).not.toBe(first.id)
    expect(second.versions).toMatchObject([{ edited: false }, { edited: true, id: first.id }])
    expect(jobs.story(project(), all(), first.id)!.docs.find((d) => d.kind === 'case')!.markdown).toContain('Mine.')
    store.deleteStory(second.id)
    expect(jobs.story(project(), all())!.id).toBe(first.id)
  })

  it('adds interview notes later', async () => {
    const story = (await generate({ includeInterview: false }))!
    await jobs.writeInterview(project(), all(), story.id, 'job')
    expect(doc('interview')).toMatchObject({ editedSections: [], canUndo: false, markdown: expect.stringContaining('Add yourself') })
  })
})

describe('export', () => {
  it('can be clean for a portfolio or complete with sources', async () => {
    const story = (await generate())!
    const clean = storyMarkdown(store, story, { doc: 'case', format: 'markdown', sources: false })
    expect(clean).toBe('# Four salads\n\n## The problem\n\nNobody knew who was bringing what.\n')
    const full = storyMarkdown(store, story, { doc: 'case', format: 'markdown', sources: true })
    expect(full).toContain('### #1\n')
    expect(full).not.toContain('### #2\n')
    const everything = storyMarkdown(store, story, { doc: 'all', format: 'markdown', sources: true })
    for (const n of [1, 8, 16]) expect(everything).toContain(`### #${n}\n`)
    expect(everything).toContain('Not chosen: Email login.')
    expect(JSON.parse(storyJson(store, story, 'potluck')).sources).toHaveLength(16)
  })
})

describe('text handling', () => {
  it('splits sections without being fooled by code', () => {
    const text = '# T\n\nIntro\n\n## A\n\n```\n## not a heading\n```\n\n### sub\n\n## B\n\nEnd'
    const sections = splitSections(text)
    expect(sections.map((s) => s.heading)).toEqual([null, 'A', 'B'])
    expect(joinSections(sections.map((s) => s.text))).toBe(`${text}\n`)
  })

  it('reads, cleans and removes references', () => {
    expect(citedIn('a [#1], b [#3 to #5], c [#9, #2] d [#7](x)')).toEqual([1, 2, 3, 4, 5, 9])
    expect(keepKnownCitations('One [#1, #40]. Two [#40]. Three [#1, #2, #3, #7, #8].', new Set([1, 2, 3, 7, 8]))).toBe('One [#1]. Two. Three [#1 to #3, #7, #8].')
    expect(withoutCitations('One [#1]. Two [#1, #2].')).toBe('One. Two.')
    expect(countWords('## A heading\n\nFour words [#1] right here.')).toBe(6)
  })

  it('accepts only quotes the person really wrote', () => {
    const { requests } = buildHistory(store, project().sessions)
    const map = new Map(requests.map((r) => [r.ref.n, r]))
    const event = (quote: string) => ({ title: 'T', detail: 'D', kind: 'idea', by: 'user', basis: 'nonsense', topic: 'x', quote, refs: ['#1', 99] })
    const { events: found, covered } = readEvents({ events: [event('We ended up with four salads last time'), event('I was devastated by the salads'), event('The first version works')], routine: [2] }, [1, 2, 3], map)
    expect(found.map((e) => e.quote)).toEqual(['We ended up with four salads last time', null, null])
    expect(found[0]).toMatchObject({ by: 'you', basis: 'interpreted', refs: [1] })
    expect(covered.sort()).toEqual([1, 2])
    expect(unknownQuotes('I said “four salads last time” and "this was never said here".', 'ended up with four salads last time')).toEqual(['this was never said here'])
  })

  it('places every event in a milestone, even forgotten ones', () => {
    const e = (id: string, n: number) => ({ id, title: id, detail: '', kind: 'request' as const, by: 'you' as const, basis: 'said' as const, topic: 't', quote: null, refs: [n], ts: n })
    const list = [e('E1', 1), e('E2', 2), e('E3', 3), e('E4', 4)]
    const { milestones } = readConnections({ milestones: [{ title: 'B', events: ['E3', 'E9'] }, { title: 'A', events: ['E1', 'E3'] }] }, list, new Set([1, 2, 3, 4]))
    expect(milestones.map((m) => [m.title, m.events])).toEqual([['A', ['E1', 'E2']], ['B', ['E3', 'E4']]])
  })

  it('corrects only what it can place exactly', () => {
    const sections = sectionsOf('case', '# T\n\n## A\n\n- One thing [#1].\n- Same. Same.\n\nAnother [#2].')
    const { sections: next, checks } = applyIssues(sections, { issues: [
      { section: 2, text: 'One thing [#1].', problem: 'p', fix: '' },
      { section: 2, text: 'Same.', problem: 'p', fix: 'Other.' },
      { section: 1, text: 'Another [#2].', problem: 'p', fix: 'Better [#2, #9].' },
      { section: 2, text: '## A', problem: 'p', fix: '## B' },
      { section: 2, text: 'never written', problem: 'p', fix: 'x' },
    ] }, new Set([1, 2]))
    expect(next[1]!.text).toBe('## A\n\n- Same. Same.\n\nBetter [#2].')
    expect(checks.map((c) => c.status)).toEqual(['fixed', 'open', 'fixed', 'open'])
  })

  it('finds sentences that claim Claude’s work', () => {
    expect(claimedWork('# I built this\n\nI provisioned a disk and it worked [#14]. I asked Claude to fix it. I then also removed the chart.\n\n- I chose tabs.')).toEqual(['I provisioned a disk and it worked [#14].', 'I then also removed the chart.'])
  })

  it('leaves no scars when it corrects something', () => {
    const [section] = applyIssues(sectionsOf('case', '## A\n\nIt was new to me [#3]. It made accounts pointless [#3]. So I kept it [#3]. It was wasted. The end.'), { issues: [
      { section: 1, text: 'It made accounts pointless [#3].', problem: 'p', fix: 'It was new to me [#3].' },
      { section: 1, text: 'It was wasted.', problem: 'p', fix: '' },
    ] }, new Set([3])).sections
    expect(section!.text).toBe('## A\n\nIt was new to me. So I kept it [#3]. The end.')
  })

  it('drops the sentence before when the correction says it again', () => {
    const fixed = (before: string) => applyIssues(sectionsOf('journey', `## A\n\nIt began well. ${before} The first took 24 sites [#4].\n\nThe end.`), { issues: [
      { section: 1, text: 'The first took 24 sites [#4].', problem: 'p', fix: 'Claude built readers one at a time in three sessions [#4].' },
    ] }, new Set([4])).sections[0]!.text
    expect(fixed('Claude built readers one at a time.')).toBe('## A\n\nIt began well. Claude built readers one at a time in three sessions [#4].\n\nThe end.')
    expect(fixed('Claude built something else entirely.')).toContain('Claude built something else entirely. Claude built readers')
  })

  it('keeps one reference for neighbouring sentences from the same request', () => {
    expect(mergeCitations('A [#6]. B. [#6] C [#6, #8]. D [#6, #8].\n\nE [#6, #8].')).toBe('A. B. [#6] C. D [#6, #8].\n\nE [#6, #8].')
  })

  it('unwraps replies', () => {
    expect(parseReply('Sure!\n```json\n{"a":1}\n```')).toEqual({ a: 1 })
    expect(() => parseReply('nothing')).toThrow()
    expect(tidyDocument('Here you go:\n\n# T\n\nText [#5].\n\n---\n\nMore', new Set([1]))).toBe('# T\n\nText.\n\nMore\n')
  })
})
