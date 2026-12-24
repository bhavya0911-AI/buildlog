import { beforeEach, describe, expect, it } from 'vitest'
import type { AskOptions } from '../src/main/ai/claude-cli'
import { AiJobs } from '../src/main/ai/jobs'
import { parseReply, readConnections, readEvents } from '../src/main/story/analyse'
import { applyIssues, claimedWork, mergeCitations, sectionsOf, tidyDocument, unknownQuotes } from '../src/main/story/check'
import { buildHistory, sourceText, toChunks } from '../src/main/story/collect'
import { storyJson, storyMarkdown } from '../src/main/story/export'
import { StoryJobs } from '../src/main/story/pipeline'
import { CASE_SYSTEM, CHECK_SYSTEM, CONNECT_SYSTEM, EVENTS_SYSTEM, INTERVIEW_SYSTEM, JOURNEY_SYSTEM, SECTION_SYSTEM } from '../src/main/story/prompts'
import { citedIn, countWords, joinSections, keepKnownCitations, splitSections, withoutCitations } from '../src/shared/sections'
import type { AiEvent, StoryDocKind, StoryOptions } from '../src/shared/types'
import { dir, engine, load, project, root, store, useHome } from './home'
import { POTLUCK, savePotluck } from './potluck'
import { FakeTranscript } from './transcript'

let events: AiEvent[]
let calls: { system: string; input: string }[]
let reply: (options: AskOptions) => string
let jobs: StoryJobs
let ai: AiJobs

/** Stands in for Claude. It notes every request it is given, so coverage can be checked. */
const answers: Record<string, (input: string) => object | string> = {
  [EVENTS_SYSTEM]: (input) => ({ events: /Note the events in requests (.+)\.$/.exec(input)![1]!.match(/\d+/g)!.map((n) => ({ title: `Event ${n}`, detail: 'It happened.', kind: 'request', by: 'you', basis: 'said', topic: 'Layout', quote: null, refs: [Number(n)] })), routine: [] }),
  [CONNECT_SYSTEM]: (input) => ({
    milestones: [{ title: 'All of it', summary: 'Everything.', events: [...input.matchAll(/^(E\d+) \[/gm)].map((m) => m[1]) }], arcs: [], struggles: [], lessons: [], unknowns: ['Who used it'],
    decisions: [{ title: 'No accounts', by: 'you', reason: 'Friends would not sign up', alternatives: ['Email login'], support: 'judgement', basis: 'said', refs: [2] }], suggestions: [{ title: 'Accounts', response: 'rejected', reason: null, refs: [1, 2] }],
  }),
  [JOURNEY_SYSTEM]: () => '# Potluck\n\nA page for shared dinners [#1].\n\n## The idea\n\nI wanted fewer salads [#1]. I built the page myself [#1].\n\n## The layout\n\nThe overview felt cluttered [#6, #99].\n',
  [CASE_SYSTEM]: () => '# Four salads\n\n## The problem\n\nNobody knew who was bringing what [#1].\n',
  [INTERVIEW_SYSTEM]: () => '# Interview notes\n\n## Why did you build it?\n\n- Four salads at one dinner [#1].\n\n**Add yourself:** who has used it since.\n',
  [CHECK_SYSTEM]: (input) => ({ issues: input.includes('I built the page myself') ? [{ section: 2, text: 'I built the page myself [#1].', problem: 'Claude built it.', fix: 'Claude built the page [#1].' }] : [] }),
  [SECTION_SYSTEM]: () => '## The idea\n\nRewritten [#1].\n\n## The layout\n\nThis one was not asked for.\n',
}
const scripted = ({ system, input }: AskOptions) => {
  const answer = answers[system]!(input)
  return typeof answer === 'string' ? answer : JSON.stringify(answer)
}
/** Does something else for one kind of question. */
const instead = (system: string, run: (options: AskOptions) => string | void) => (reply = (o) => (o.system === system && run(o)) || scripted(o))

useHome()
beforeEach(async () => {
  events = []
  calls = []
  reply = scripted
  ai = new AiJobs(store, dir, (e) => events.push(e), async (options) => {
    calls.push({ system: options.system, input: options.input })
    if (options.signal.aborted) throw new DOMException('Cancelled', 'AbortError')
    return { text: reply(options), model: 'test-model' }
  })
  jobs = new StoryJobs(store, ai, () => [root])
  savePotluck(root)
  await engine.scan()
})

const all = () => store.projects()
const potluck = () => project(POTLUCK)
const history = () => buildHistory(store, potluck().sessions)
const setup = () => jobs.setup(potluck(), all())
const picked = () => setup().candidates.filter((c) => c.selected).map((c) => c.sessionId)
const story = (id?: string) => jobs.story(potluck(), all(), id)
const generate = async (patch: Partial<StoryOptions> = {}) => {
  await jobs.generate(potluck(), all(), { sessionIds: picked(), context: '', includeInterview: true, readAgain: false, ...patch }, 'job')
  return story()
}
const doc = (kind: StoryDocKind = 'journey', id?: string) => story(id)!.docs.find((d) => d.kind === kind)!
const texts = (kind?: StoryDocKind) => splitSections(doc(kind).markdown).map((s) => s.text)
const asked = (system: string) => calls.filter((c) => c.system === system)
const ask = (n: string, cwd: string, at: string, text: string, say: string) => {
  const t = new FakeTranscript(`${n.repeat(4)}-0000-4000-8000-000000000001`, cwd, at)
  t.ask(text)
  return t.say(say)
}

it('offers every session of the project, and others that touched it only as a suggestion', async () => {
  const other = ask('ab', '/work/other', '2026-03-10T10:00:00Z', 'Fix the title in the potluck app', 'On it.')
  other.write(`${POTLUCK}/index.html`, '<title>Potluck</title>\n')
  await load(other)
  const { candidates, gaps } = setup()
  expect(candidates.filter((c) => c.selected)).toHaveLength(6)
  expect(candidates.find((c) => c.title === 'Server disk check')).toMatchObject({ relation: 'related', selected: false, reason: 'Ran in server, a folder inside this project' })
  expect(candidates.find((c) => c.sessionId === other.sessionId)).toMatchObject({ selected: false, reason: 'Changed 1 file in this project from other' })
  expect(candidates.some((c) => c.title === 'Tax spreadsheet')).toBe(false)
  expect(candidates.filter((c) => c.repeated > 0).map((c) => c.title)).toEqual(['First version of Potluck (fork)'])
  expect(gaps.join(' ')).toMatch(/1 earlier session from this project is missing/)
})

describe('the history', () => {
  it('puts every session on one clock, with forked requests once and rejected options kept', () => {
    const { requests, repeated } = history()
    expect([requests.length, repeated.length]).toEqual([16, 4])
    expect(requests.map((r) => r.ref.n)).toEqual(requests.map((_, i) => i + 1))
    const times = requests.map((r) => r.ref.ts)
    expect(times).toEqual(times.toSorted((a, b) => a - b))
    expect(requests[0]).toMatchObject({ text: expect.stringContaining('four salads'), ref: { sessionTitle: 'First version of Potluck' } })
    const choice = requests.find((r) => r.text.includes('feels cluttered'))!.text
    for (const part of ['offered: Tabs: One panel at a time', 'offered: Collapsible panels', 'answer: One list']) expect(choice).toContain(part)
    expect(sourceText(requests, [1, 2, 3], 1e6)).not.toContain('shortened here')
    const short = sourceText(requests, requests.map((r) => r.ref.n), 4_000)
    expect(short).toContain('shortened here')
    expect(short.length).toBeLessThan(6_500)
  })

  it('splits without losing a single character, even inside one huge request', async () => {
    const t = ask('cd', '/work/big', '2026-04-01T10:00:00Z', Array.from({ length: 4_000 }, (_, i) => `word${i}`).join(' '), 'Read.')
    for (let i = 0; i < 30; i++) {
      t.ask(`Request number ${i}`)
      t.say(`Reply ${i} `.repeat(60))
    }
    await load(t)
    const { requests } = buildHistory(store, project('/work/big').sessions)
    const chunks = toChunks(requests, 9_000)
    const text = chunks.map((c) => c.text).join('\n')
    expect(chunks.length).toBeGreaterThan(4)
    expect(new Set(chunks.flatMap((c) => c.refs)).size).toBe(31)
    for (const i of [0, 1, 1_999, 3_999]) expect(text).toContain(`word${i}`)
    expect(chunks.every((c) => c.text.length < 9_400)).toBe(true)
    // The first parts stay the same when more is added later, so they are not read twice.
    expect(toChunks(requests.slice(0, 20), 9_000)[2]!.text).toBe(chunks[2]!.text)
  })
})

describe('generating', () => {
  it('writes, checks, stores and exports all documents, and counts later work apart from them', async () => {
    const made = (await generate())!
    expect(events.at(-1)).toMatchObject({ type: 'done' })
    expect([...new Set(events.flatMap((e) => (e.type === 'progress' ? [e.progress.stage] : [])))]).toEqual(['read', 'connect', 'write', 'check'])
    expect(made.docs.map((d) => d.kind).sort()).toEqual(['case', 'interview', 'journey'])
    expect(doc().markdown).toContain('Claude built the page [#1].')
    expect(doc().markdown).not.toContain('I built the page myself')
    expect(doc().markdown).toContain('cluttered [#6].')
    expect(made).toMatchObject({ checks: [{ doc: 'journey', status: 'fixed' }], newRequests: 0, newSessions: 0 })
    expect(made.checkedAt).not.toBeNull()

    const markdown = (kind: 'case' | 'all', sources: boolean) => storyMarkdown(store, made, { doc: kind, format: 'markdown', sources })
    expect(markdown('case', false)).toBe('# Four salads\n\n## The problem\n\nNobody knew who was bringing what.\n')
    expect(markdown('case', true)).toContain('### #1\n')
    expect(markdown('case', true)).not.toContain('### #2\n')
    for (const part of ['### #1\n', '### #8\n', '### #16\n', 'Not chosen: Email login.']) expect(markdown('all', true)).toContain(part)
    expect(JSON.parse(storyJson(store, made, 'potluck')).sources).toHaveLength(16)

    const five = savePotluck(root).sessions[4]!
    five.ask('Now build the reminder text')
    await load(five.say('Built.'), ask('bc', POTLUCK, '2026-03-21T10:00:00Z', 'A new session', 'Hello.'))
    expect(story()).toMatchObject({ newRequests: 1, newSessions: 1, docs: made.docs })
  })

  it('asks again about requests that were skipped, and admits it when that fails', async () => {
    instead(EVENTS_SYSTEM, (o) => {
      const value = JSON.parse(scripted(o))
      return JSON.stringify({ ...value, events: value.events.filter((e: any) => e.refs[0] !== 7) })
    })
    const made = (await generate())!
    expect(asked(EVENTS_SYSTEM).map((c) => /Note the events in requests #7\.$/.test(c.input))).toEqual([false, true])
    expect(made.gaps.join(' ')).toContain('do not mention request #7')
  })

  it('explains a broken reply once, then gives up with a clear error and keeps what was read', async () => {
    instead(CONNECT_SYSTEM, () => 'Sorry, here is some text')
    expect(await generate()).toBeNull()
    expect(events.at(-1)).toMatchObject({ type: 'error' })
    expect(asked(CONNECT_SYSTEM)).toHaveLength(2)
    reply = scripted
    for (const [readAgain, reads] of [[false, 0], [true, 1]] as const) {
      calls = []
      expect(await generate({ readAgain })).not.toBeNull()
      expect(asked(EVENTS_SYSTEM)).toHaveLength(reads)
    }
  })

  it('stores nothing when stopped, but keeps the documents when only the check cannot finish', async () => {
    instead(CONNECT_SYSTEM, () => ai.cancel('job'))
    expect(await generate()).toBeNull()
    expect(events.at(-1)).toMatchObject({ type: 'cancelled' })
    instead(CHECK_SYSTEM, () => { throw new Error('Usage limit reached') })
    expect(await generate()).toMatchObject({ docs: [{}, {}, {}], checkedAt: null })
  })

  it('leaves out sessions that were not picked, passes on what you add, and can add interview notes later', async () => {
    const ids = potluck().sessions.filter((s) => s.title === 'Drag and drop').map((s) => s.id)
    const made = (await generate({ sessionIds: ids, context: 'Eight friends used it twice.', includeInterview: false }))!
    expect(made.refs.map((r) => r.sessionTitle)).toEqual(['Drag and drop', 'Drag and drop', 'Drag and drop'])
    expect(calls.map((c) => c.input).join('')).not.toContain('four salads')
    expect(asked(JOURNEY_SYSTEM)[0]!.input).toContain('Eight friends used it twice.')
    expect(made.docs).toHaveLength(2)
    // Next time, the same sessions are ticked.
    expect(picked()).toEqual(ids)
    await jobs.writeInterview(potluck(), all(), made.id, 'job')
    expect(doc('interview')).toMatchObject({ editedSections: [], canUndo: false, markdown: expect.stringContaining('Add yourself') })
  })
})

describe('editing', () => {
  it('saves, marks and undoes your own changes', async () => {
    const { id } = (await generate())!
    const [original, before] = [doc().markdown, texts()[1]!]
    jobs.saveSection(id, 'journey', 1, before, '## The idea\n\nIt was five salads.')
    expect(doc()).toMatchObject({ editedSections: ['The idea'], canUndo: true })
    expect(() => jobs.saveSection(id, 'journey', 1, before, 'late')).toThrow(/changed while you were editing/)
    jobs.saveSection(id, 'journey', 2, texts()[2]!, '')
    expect(texts()).toHaveLength(2)
    for (let i = 0; i < 2; i++) store.undoStoryDoc(id, 'journey')
    expect(doc()).toMatchObject({ markdown: original, editedAt: null, canUndo: false })
  })

  it('rewrites only the section you asked for, and never one that changed meanwhile', async () => {
    const { id } = (await generate())!
    const [first, , third] = texts()
    jobs.saveSection(id, 'journey', 2, third!, '## The layout\n\nMy own words.')
    const rewrite = (wish: string) => jobs.rewriteSection(potluck(), all(), id, 'journey', 1, wish, 'job')
    await rewrite('Make it shorter')
    expect(texts()).toEqual([first, '## The idea\n\nRewritten [#1].', '## The layout\n\nMy own words.'])
    expect(doc().editedSections).toEqual(['The layout'])
    expect(asked(SECTION_SYSTEM)[0]!.input).toContain('Make it shorter')
    instead(SECTION_SYSTEM, () => jobs.saveSection(id, 'journey', 1, texts()[1]!, '## The idea\n\nTyped meanwhile.'))
    await rewrite('')
    expect(events.at(-1)).toMatchObject({ type: 'error', message: expect.stringContaining('your version was kept') })
    expect(doc().markdown).toContain('Typed meanwhile.')
  })

  it('keeps an edited version when a new story is written', async () => {
    const { id } = (await generate())!
    jobs.saveSection(id, 'case', 1, texts('case')[1]!, '## The problem\n\nMine.')
    const second = (await generate())!
    expect(second.versions).toMatchObject([{ edited: false }, { edited: true, id }])
    expect(doc('case', id).markdown).toContain('Mine.')
    store.deleteStory(second.id)
    expect(story()!.id).toBe(id)
  })
})

describe('text handling', () => {
  it('splits sections without being fooled by code, and unwraps replies', () => {
    const text = '# T\n\nIntro\n\n## A\n\n```\n## not a heading\n```\n\n### sub\n\n## B\n\nEnd'
    const sections = splitSections(text)
    expect(sections.map((s) => s.heading)).toEqual([null, 'A', 'B'])
    expect(joinSections(sections.map((s) => s.text))).toBe(`${text}\n`)
    expect(parseReply('Sure!\n```json\n{"a":1}\n```')).toEqual({ a: 1 })
    expect(() => parseReply('nothing')).toThrow()
    expect(tidyDocument('Here you go:\n\n# T\n\nText [#5].\n\n---\n\nMore', new Set([1]))).toBe('# T\n\nText.\n\nMore\n')
  })

  it('reads, cleans, merges and removes references', () => {
    expect(citedIn('a [#1], b [#3 to #5], c [#9, #2] d [#7](x)')).toEqual([1, 2, 3, 4, 5, 9])
    expect(keepKnownCitations('One [#1, #40]. Two [#40]. Three [#1, #2, #3, #7, #8].', new Set([1, 2, 3, 7, 8]))).toBe('One [#1]. Two. Three [#1 to #3, #7, #8].')
    expect(withoutCitations('One [#1]. Two [#1, #2].')).toBe('One. Two.')
    expect(countWords('## A heading\n\nFour words [#1] right here.')).toBe(6)
    expect(mergeCitations('A [#6]. B. [#6] C [#6, #8]. D [#6, #8].\n\nE [#6, #8].')).toBe('A. B. [#6] C. D [#6, #8].\n\nE [#6, #8].')
  })

  it('accepts only quotes the person really wrote, and finds sentences that claim Claude’s work', () => {
    const event = (quote: string) => ({ title: 'T', detail: 'D', kind: 'idea', by: 'user', basis: 'nonsense', topic: 'x', quote, refs: ['#1', 99] })
    const { events: found, covered } = readEvents({ events: ['We ended up with four salads last time', 'I was devastated by the salads', 'The first version works'].map(event), routine: [2] }, [1, 2, 3], new Map(history().requests.map((r) => [r.ref.n, r])))
    expect(found.map((e) => e.quote)).toEqual(['We ended up with four salads last time', null, null])
    expect(found[0]).toMatchObject({ by: 'you', basis: 'interpreted', refs: [1] })
    expect(covered.sort()).toEqual([1, 2])
    expect(unknownQuotes('I said “four salads last time” and "this was never said here".', 'ended up with four salads last time')).toEqual(['this was never said here'])
    expect(claimedWork('# I built this\n\nI provisioned a disk and it worked [#14]. I asked Claude to fix it. I then also removed the chart.\n\n- I chose tabs.')).toEqual(['I provisioned a disk and it worked [#14].', 'I then also removed the chart.'])
  })

  it('places every event in a milestone, even forgotten ones', () => {
    const list = [1, 2, 3, 4].map((n) => ({ id: `E${n}`, title: '', detail: '', kind: 'request' as const, by: 'you' as const, basis: 'said' as const, topic: 't', quote: null, refs: [n], ts: n }))
    const { milestones } = readConnections({ milestones: [{ title: 'B', events: ['E3', 'E9'] }, { title: 'A', events: ['E1', 'E3'] }] }, list, new Set([1, 2, 3, 4]))
    expect(milestones.map((m) => [m.title, m.events])).toEqual([['A', ['E1', 'E2']], ['B', ['E3', 'E4']]])
  })

  it('corrects only what it can place exactly, and leaves no scars', () => {
    const apply = (text: string, ...issues: [section: number, text: string, fix: string][]) => {
      const { sections, checks } = applyIssues(sectionsOf('case', text), { issues: issues.map(([section, text, fix]) => ({ section, text, problem: 'p', fix })) }, new Set([1, 2, 3, 4]))
      return { text: sections.at(-1)!.text, checks: checks.map((c) => c.status) }
    }
    expect(apply('# T\n\n## A\n\n- One thing [#1].\n- Same. Same.\n\nAnother [#2].', [2, 'One thing [#1].', ''], [2, 'Same.', 'Other.'], [1, 'Another [#2].', 'Better [#2, #9].'], [2, '## A', '## B'], [2, 'never written', 'x']))
      .toEqual({ text: '## A\n\n- Same. Same.\n\nBetter [#2].', checks: ['fixed', 'open', 'fixed', 'open'] })
    expect(apply('## A\n\nIt was new to me [#3]. It made accounts pointless [#3]. So I kept it [#3]. It was wasted. The end.', [1, 'It made accounts pointless [#3].', 'It was new to me [#3].'], [1, 'It was wasted.', '']).text)
      .toBe('## A\n\nIt was new to me. So I kept it [#3]. The end.')
    // The sentence before goes when the correction says it again.
    const fixed = (before: string) => apply(`## A\n\nIt began well. ${before} The first took 24 sites [#4].\n\nThe end.`, [1, 'The first took 24 sites [#4].', 'Claude built readers one at a time in three sessions [#4].']).text
    expect(fixed('Claude built readers one at a time.')).toBe('## A\n\nIt began well. Claude built readers one at a time in three sessions [#4].\n\nThe end.')
    expect(fixed('Claude built something else entirely.')).toContain('Claude built something else entirely. Claude built readers')
  })
})
