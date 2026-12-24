import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { pairTurns, type ChatEvent, type ChatModel, type ChatTurn } from '../src/shared/chat'
import { ClaudeAgent, chatArgs } from '../src/main/chat/claude'
import { ChatManager } from '../src/main/chat/manager'
import { withChats } from '../src/main/chat/pending'
import { finishStep, isQuiet, stepFor } from '../src/main/chat/steps'
import { folderName, sessionCwd } from '../src/main/chat/where'
import { NO_PROJECT, type ProjectSummary, type SessionSummary } from '../src/shared/types'
import type { PlanLimits } from '../src/shared/usage'
import { tempDir } from './transcript'

const FAKE = join(import.meta.dirname, 'fixtures', 'fake-claude.mjs')
const AUTO = { mode: 'auto' as const, model: 'opus' }

let dir: string
let log: string
let events: ChatEvent[]
let models: ChatModel[]
let limits: PlanLimits | null
let windows: Record<string, number>
let chats: ChatManager

const until = async (check: () => boolean, ms = 5_000) => {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error('Timed out')
    await new Promise((r) => setTimeout(r, 15))
  }
}
const logged = () => readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
const runs = () => logged().filter((l) => l.args).map((l) => l.args as string[])
const sent = () => logged().filter((l) => l.got).map((l) => l.got)
const turn = (id: string): ChatTurn => chats.list().find((c) => c.sessionId === id)!.turns.at(-1)!
const askOf = (id: string) => turn(id).blocks.find((b) => b.type === 'ask' && !b.outcome)!

beforeEach(() => {
  dir = tempDir()
  log = join(dir, 'log.jsonl')
  writeFileSync(log, '')
  mkdirSync(join(dir, 'potluck', 'src'), { recursive: true })
  events = []
  models = []
  limits = null
  windows = {}
  const agent = new ClaudeAgent(async () => ({ path: FAKE, env: { ...process.env, FAKE_LOG: log } }))
  chats = new ChatManager({ claude: agent }, (e) => events.push(e), { models: (m) => (models = m), limits: (l) => (limits = l), window: (model, size) => (windows[model] = size) })
})

afterEach(() => {
  chats.closeAll()
  rmSync(dir, { recursive: true, force: true })
})

const place = () => ({ cwd: join(dir, 'potluck'), projectId: join(dir, 'potluck') })

describe('starting Claude', () => {
  it('starts a new session under an id Buildlog chose, in the mode and model picked', () => {
    const args = chatArgs({ cwd: '/p', sessionId: 'new-id', resume: null, fork: false, options: { mode: 'ask', model: 'sonnet' } })
    expect(args).toEqual(expect.arrayContaining(['--session-id', 'new-id', '--permission-mode', 'default', '--model', 'sonnet', '--input-format', 'stream-json']))
    expect(args).not.toContain('--resume')
    expect(args).not.toContain('--dangerously-skip-permissions')
  })

  it('continues a session, or a copy of it under a new id', () => {
    const resume = chatArgs({ cwd: '/p', sessionId: 'old', resume: 'old', fork: false, options: AUTO })
    expect(resume).toEqual(expect.arrayContaining(['--resume', 'old', '--permission-mode', 'auto']))
    expect(resume).not.toContain('--session-id')
    const fork = chatArgs({ cwd: '/p', sessionId: 'copy', resume: 'old', fork: true, options: { mode: 'plan', model: 'haiku' } })
    expect(fork).toEqual(expect.arrayContaining(['--resume', 'old', '--fork-session', '--session-id', 'copy', '--permission-mode', 'plan']))
  })
})

describe('letting go of a chat', () => {
  it('ends with its session when that is deleted, and does not come back', async () => {
    const id = chats.create(place(), 'hello', [], AUTO)
    await until(() => turn(id).status === 'done')
    expect(chats.pids().size).toBe(1)
    events.length = 0
    chats.forget(id)
    expect(chats.starting()).toEqual([])
    expect(chats.pids().size).toBe(0)
    expect(withChats([], chats.starting())).toEqual([])
    await new Promise((r) => setTimeout(r, 80))
    expect(events).toEqual([{ type: 'gone', sessionId: id, saved: false }])
  })

  it('is closed even when Claude was still starting', async () => {
    const id = chats.create(place(), 'hello', [], AUTO)
    chats.forget(id)
    await new Promise((r) => setTimeout(r, 400))
    expect(chats.list()).toEqual([])
    expect(sent().filter((m) => m.type === 'user')).toEqual([])
  })
})

describe('a chat that has been quiet for a while', () => {
  const real = globalThis.setTimeout
  /** What the app would do after 15 quiet minutes. */
  let later: (() => void) | null = null
  beforeEach(() => {
    globalThis.setTimeout = ((run: () => void, ms?: number) => {
      if (ms !== 15 * 60_000) return real(run, ms)
      later = run
      return real(() => {}, 0)
    }) as typeof setTimeout
  })
  afterEach(() => void (globalThis.setTimeout = real))

  it('is let go once its reply is saved, and asked about again until then', async () => {
    let saved = false
    const agent = new ClaudeAgent(async () => ({ path: FAKE, env: { ...process.env, FAKE_LOG: log } }))
    chats = new ChatManager({ claude: agent }, (e) => events.push(e), { stored: () => saved })
    const id = chats.create(place(), 'hello', [], AUTO)
    await until(() => turn(id).status === 'done' && later !== null)
    const first = later!
    later = null
    first()
    expect(chats.has(id)).toBe(true)
    expect(later).not.toBeNull()
    saved = true
    later!()
    expect(chats.has(id)).toBe(false)
    expect(events.at(-1)).toEqual({ type: 'gone', sessionId: id, saved: true })
  })
})

describe('context and plan limits', () => {
  const contextOf = (id: string) => chats.list().find((c) => c.sessionId === id)!.context

  it('shows what fills the context window once Claude has replied, without sending a message for it', async () => {
    const id = chats.create(place(), 'hello', [], AUTO)
    expect(contextOf(id)).toBeNull()
    await until(() => !!contextOf(id)?.parts.length)
    expect(contextOf(id)).toMatchObject({
      used: 22_000, size: 1_000_000, compactAt: 967_000,
      // Only what is really in the window, largest first.
      parts: [{ name: 'Messages', tokens: 11_000 }, { name: 'System tools', tokens: 8_000 }, { name: 'System prompt', tokens: 3_000 }],
    })
    expect(windows).toEqual({ 'claude-opus-5-5': 1_000_000 })
    expect(sent().filter((m) => m.type === 'user')).toHaveLength(1)
    expect(events.some((e) => e.type === 'chat' && e.chat.context?.used === 22_000)).toBe(true)
  })

  it('grows while Claude works, and everything added counts as messages', async () => {
    const id = chats.create(place(), 'hello', [], AUTO)
    await until(() => !!contextOf(id)?.parts.length)
    events.length = 0
    await chats.send(id, 'more', [], AUTO)
    await until(() => turn(id).status === 'done')
    const grown = events.flatMap((e) => (e.type === 'chat' && e.chat.context ? [e.chat.context] : [])).find((c) => c.used === 21_500)!
    expect(grown.parts).toEqual([{ name: 'Messages', tokens: 10_500 }, { name: 'System tools', tokens: 8_000 }, { name: 'System prompt', tokens: 3_000 }])
  })

  it('still shows the total with a Claude Code that does not know the question', async () => {
    process.env.FAKE_OLD = '1'
    try {
      const id = chats.create(place(), 'hello', [], AUTO)
      await until(() => turn(id).status === 'done')
      await new Promise((r) => setTimeout(r, 80))
      expect(contextOf(id)).toMatchObject({ used: 21_500, size: 1_000_000, compactAt: null, parts: [] })
    } finally {
      delete process.env.FAKE_OLD
    }
  })

  it('passes on the plan limits that come with a reply', async () => {
    const id = chats.create(place(), 'limits please', [], AUTO)
    await until(() => turn(id).status === 'done')
    expect(limits!.limits).toEqual([
      { id: 'five_hour', name: '5-hour limit', used: 0.25, resets: 1_800_000_000_000 },
      { id: 'seven_day', name: 'Weekly limit', used: 0.6, resets: 1_800_400_000_000 },
    ])
  })
})

describe('a conversation', () => {
  it('streams the reply, then finishes, and learns the models on offer', async () => {
    const id = chats.create(place(), 'hello there', [], AUTO)
    await until(() => turn(id).status === 'done')
    const text = turn(id).blocks.filter((b) => b.type === 'text')
    expect(text).toHaveLength(1)
    expect(text[0]).toMatchObject({ text: 'You said: hello there' })
    expect(runs()[0]).toEqual(expect.arrayContaining(['--session-id', id]))
    expect(logged()[0].cwd).toMatch(/potluck$/)
    expect(models).toEqual([{ id: 'opus', name: 'Opus 9', description: 'Big' }])
    // The message is sent with Buildlog's id, so the transcript's request has the same one.
    const message = sent().find((m) => m.type === 'user')
    expect(message.uuid).toBe(turn(id).id)
    expect(events.some((e) => e.type === 'status' && e.status === 'working') || events.some((e) => e.type === 'turn')).toBe(true)
  })

  it('asks before an edit, hides the step until then, and shows the change once allowed', async () => {
    const id = chats.create(place(), 'edit the name', [], { mode: 'ask', model: 'opus' })
    await until(() => turn(id).status === 'waiting')
    const ask = askOf(id)
    expect(ask).toMatchObject({ type: 'ask', ask: { kind: 'tool', title: 'Allow Claude to edit this file?', detail: 'src/name.ts' } })
    expect(turn(id).blocks.some((b) => b.type === 'step')).toBe(false)
    chats.answer(id, ask.id, { kind: 'allow', remember: true })
    await until(() => turn(id).status === 'done')
    const step = turn(id).blocks.find((b) => b.type === 'step')
    expect(step).toMatchObject({ step: { kind: 'edit', label: 'Edited', detail: 'src/name.ts', status: 'done', additions: 1, deletions: 1 } })
    expect(turn(id).blocks.find((b) => b.type === 'ask')).toMatchObject({ outcome: 'allowed', reply: 'for this session' })
    // "For this session" is never written to a settings file.
    const response = sent().find((m) => m.type === 'control_response').response.response
    expect(response.behavior).toBe('allow')
    expect(response.updatedPermissions).toEqual([{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }])
  })

  it('leaves things as they are when you say no', async () => {
    const id = chats.create(place(), 'edit the name', [], { mode: 'ask', model: 'opus' })
    await until(() => turn(id).status === 'waiting')
    chats.answer(id, askOf(id).id, { kind: 'deny' })
    await until(() => turn(id).status === 'done')
    expect(turn(id).blocks.find((b) => b.type === 'ask')).toMatchObject({ outcome: 'denied' })
    expect(turn(id).blocks.some((b) => b.type === 'step')).toBe(false)
    expect(sent().find((m) => m.type === 'control_response').response.response.behavior).toBe('deny')
  })

  it('passes your choice back when Claude asks a question', async () => {
    const id = chats.create(place(), 'question please', [], AUTO)
    await until(() => turn(id).status === 'waiting')
    expect(askOf(id)).toMatchObject({ ask: { kind: 'question', questions: [{ question: 'Tea or coffee?', options: [{ label: 'Tea' }, { label: 'Coffee' }] }] } })
    chats.answer(id, askOf(id).id, { kind: 'answers', answers: { 'Tea or coffee?': 'Coffee' } })
    await until(() => turn(id).status === 'done')
    expect(turn(id).blocks.at(-1)).toMatchObject({ type: 'text', text: 'You picked Coffee.' })
  })

  it('stops when asked, and drops the question it was waiting on', async () => {
    const id = chats.create(place(), 'stop me', [], { mode: 'ask', model: 'opus' })
    await until(() => turn(id).status === 'waiting')
    chats.stop(id)
    await until(() => turn(id).status === 'stopped')
    expect(turn(id).blocks.find((b) => b.type === 'ask')).toMatchObject({ outcome: 'withdrawn' })
    expect(sent().some((m) => m.type === 'control_request' && m.request.subtype === 'interrupt')).toBe(true)
  })

  it('hides keys it recognises in what it shows', async () => {
    const id = chats.create(place(), 'secret', [], AUTO)
    await until(() => turn(id).status === 'done')
    const text = turn(id).blocks.find((b) => b.type === 'text')
    expect(JSON.stringify(text)).not.toContain('sk-ant-api03-abcdefghijklmnop')
    expect(JSON.stringify(events)).not.toContain('sk-ant-api03-abcdefghijklmnop')
  })

  it('shows what a command such as /cost says', async () => {
    const id = chats.create(place(), '/cost', [], AUTO)
    await until(() => turn(id).status === 'done')
    expect(turn(id).blocks).toEqual([expect.objectContaining({ type: 'text', text: 'Total cost: $0.00' })])
  })

  it('says so when Claude Code ends unexpectedly, and starts again on the next message', async () => {
    const id = chats.create(place(), 'crash now', [], AUTO)
    await until(() => turn(id).status === 'failed')
    expect(turn(id).blocks.some((b) => b.type === 'note' && b.tone === 'error')).toBe(true)
    await chats.send(id, 'are you back', [], AUTO)
    await until(() => turn(id).status === 'done')
    expect(runs()).toHaveLength(2)
    expect(runs()[1]).toEqual(expect.arrayContaining(['--resume', id]))
  })

  it('says when the mode asked for is not available', async () => {
    const agent = new ClaudeAgent(async () => ({ path: FAKE, env: { ...process.env, FAKE_LOG: log, FAKE_NO_AUTO: '1' } }))
    chats = new ChatManager({ claude: agent }, (e) => events.push(e))
    const id = chats.create(place(), 'hello', [], AUTO)
    await until(() => turn(id).status === 'done')
    expect(turn(id).blocks[0]).toMatchObject({ type: 'note', text: 'Auto is not available here, so Claude works in Ask first mode.' })
  })

  it('shows a new mode at once, and passes it on to Claude', async () => {
    const id = chats.create(place(), 'hello', [], AUTO)
    await until(() => turn(id).status === 'done')
    events = []
    chats.setOptions(id, { mode: 'plan', model: 'opus' })
    expect(events).toContainEqual(expect.objectContaining({ type: 'chat', chat: expect.objectContaining({ options: { mode: 'plan', model: 'opus' } }) }))
    await until(() => sent().some((m) => m.request?.subtype === 'set_permission_mode'))
    expect(sent().find((m) => m.request?.subtype === 'set_permission_mode').request.mode).toBe('plan')
  })

  it('will not take a second message while Claude is still on the first', async () => {
    const id = chats.create(place(), 'question please', [], AUTO)
    await until(() => turn(id).status === 'waiting')
    await expect(chats.send(id, 'another', [], AUTO)).rejects.toThrow('still working')
  })
})

describe('older sessions', () => {
  it('continues a saved session from its own folder', async () => {
    await chats.send('saved-session', 'carry on', [], AUTO, place())
    await until(() => turn('saved-session').status === 'done')
    expect(runs()[0]).toEqual(expect.arrayContaining(['--resume', 'saved-session']))
    expect(runs()[0]).not.toContain('--session-id')
  })

  it('finds the folder a session ran in from its transcript', () => {
    const cwd = '/Users/me/work/shop'
    const folder = join(dir, 'projects', folderName(cwd))
    mkdirSync(folder, { recursive: true })
    const path = join(folder, 'a.jsonl')
    writeFileSync(path, [{ type: 'summary' }, { cwd: '/Users/me/work/shop/.claude/worktrees/x' }, { cwd }].map((r) => JSON.stringify(r)).join('\n'))
    expect(sessionCwd(path)).toBe(cwd)
    writeFileSync(path, JSON.stringify({ cwd: '/elsewhere' }))
    expect(sessionCwd(path)).toBe('/elsewhere')
    expect(sessionCwd(join(dir, 'missing.jsonl'))).toBeNull()
  })
})

describe('sessions not saved yet', () => {
  const stored = (id: string, project: string): SessionSummary => ({
    id, projectId: project, projectName: 'shop', title: 'Old work', titleSource: 'prompt', startedAt: 1, updatedAt: 1, promptCount: 3, fileCount: 2, lastActivity: null, syncState: 'synced', syncError: null,
    lastSyncedAt: 1, sourcePath: '/x.jsonl', sourceBytes: 1, forkedFrom: null, claudeVersion: null, gitBranch: null, compactions: 0, skippedLines: 0, hasDoc: false, agent: 'claude', context: null,
  })
  const projects = (): ProjectSummary[] => [{ id: '/work/shop', name: 'shop', path: '/work/shop', updatedAt: 1, sessions: [stored('old', '/work/shop')] }]

  it('are shown at once, at the top of their project', () => {
    const list = withChats(projects(), [{ sessionId: 'new', projectId: '/work/shop', forkOf: null, title: 'Add a reminder button next to the link', startedAt: 5, agent: 'claude' }])
    expect(list[0]!.sessions.map((s) => s.id)).toEqual(['new', 'old'])
    expect(list[0]!.sessions[0]).toMatchObject({ title: 'Add a reminder button next to the link', syncState: 'live', agent: 'claude', sourcePath: '' })
  })

  it('make a project for a folder Buildlog has not seen, and copies keep the original title', () => {
    const list = withChats(projects(), [
      { sessionId: 'n', projectId: '/work/garden', forkOf: null, title: 'Start', startedAt: 5, agent: 'claude' },
      { sessionId: 'c', projectId: '/work/shop', forkOf: 'old', title: 'More', startedAt: 6, agent: 'claude' },
    ])
    expect(list.map((p) => p.name)).toEqual(['garden', 'shop'])
    expect(list[1]!.sessions[0]).toMatchObject({ id: 'c', title: 'Old work', forkedFrom: 'old', promptCount: 4 })
  })

  it('give way to the stored session once it has been read', () => {
    const list = withChats(projects(), [{ sessionId: 'old', projectId: '/work/shop', forkOf: null, title: 'x', startedAt: 5, agent: 'claude' }])
    expect(list[0]!.sessions).toHaveLength(1)
    const copy = withChats([{ ...projects()[0]!, sessions: [stored('old', '/work/shop'), stored('c', '/work/shop')] }], [{ sessionId: 'c', projectId: '/work/shop', forkOf: 'old', title: 'x', startedAt: 5, agent: 'claude' }])
    expect(copy[0]!.sessions.find((s) => s.id === 'c')).toMatchObject({ forkedFrom: 'old' })
    expect(withChats([], [{ sessionId: 'n', projectId: NO_PROJECT, forkOf: null, title: '', startedAt: 1, agent: 'claude' }])[0]).toMatchObject({ name: NO_PROJECT, sessions: [{ title: 'New session' }] })
  })
})

describe('joining the chat with saved requests', () => {
  it('pairs by id, then by the same words close in time, each request once', () => {
    const entries = [{ id: 'a', prompt: 'Make a plan', ts: 1_000 }, { id: 'b', prompt: 'Make a plan', ts: 60_000 }, { id: 'c', prompt: 'Other', ts: 70_000 }]
    const live = [{ id: 'b', prompt: 'Make a plan', ts: 59_000 }, { id: 'x', prompt: 'Other', ts: 69_500 }, { id: 'y', prompt: 'Make a plan', ts: 61_000 }]
    const pairs = pairTurns(entries, live)
    expect(pairs.get('b')?.id).toBe('b')
    expect(pairs.get('c')?.id).toBe('x')
    // The second live "Make a plan" may stand for the first saved one, but never twice over.
    expect([...pairs.values()].filter((t) => t.id === 'b')).toHaveLength(1)
    expect(new Set([...pairs.values()].map((t) => t.id)).size).toBe(pairs.size)
  })
})

describe('steps', () => {
  it('describes each tool in plain words, with paths from the project folder', () => {
    expect(stepFor('Read', { file_path: '/p/src/a.ts' }, '/p')).toMatchObject({ kind: 'read', label: 'Read', detail: 'src/a.ts', status: 'running' })
    expect(stepFor('Bash', { command: 'npm test\nnpm run build' }, '/p')).toMatchObject({ kind: 'run', label: 'Ran', detail: 'npm test …' })
    expect(stepFor('WebSearch', { query: 'shadcn' }, '/p')).toMatchObject({ kind: 'web', detail: 'shadcn' })
    expect(stepFor('mcp__figma__get_screenshot', {}, '/p')).toMatchObject({ kind: 'tool', label: 'Used', detail: 'figma: get screenshot' })
  })

  it('adds what came back: output, or the change with its diff', () => {
    const run = finishStep(stepFor('Bash', { command: 'npm test' }, '/p'), 'Bash', { command: 'npm test' }, { content: 'ok' }, { stdout: '14 passed', stderr: '' }, '/p')
    expect(run).toMatchObject({ status: 'done', output: '14 passed' })
    const created = finishStep(stepFor('Write', { file_path: '/p/b.ts', content: 'a\nb\n' }, '/p'), 'Write', { file_path: '/p/b.ts', content: 'a\nb\n' }, { content: 'File created' }, { type: 'create', filePath: '/p/b.ts', content: 'a\nb\n', structuredPatch: [] }, '/p')
    expect(created).toMatchObject({ label: 'Created', detail: 'b.ts', additions: 2, deletions: 0 })
    const failed = finishStep(stepFor('Bash', { command: 'x' }, '/p'), 'Bash', { command: 'x' }, { content: 'not found', is_error: true }, undefined, '/p')
    expect(failed).toMatchObject({ status: 'error', output: 'not found' })
    const refused = finishStep(stepFor('Bash', { command: 'x' }, '/p'), 'Bash', { command: 'x' }, { content: "The user doesn't want to proceed with this tool use.", is_error: true }, undefined, '/p')
    expect(refused).toMatchObject({ status: 'denied', output: null })
  })

  it('leaves out Claude’s own bookkeeping', () => {
    expect(isQuiet('TodoWrite', {})).toBe(true)
    expect(isQuiet('Write', { file_path: '/Users/me/.claude/plans/a.md' })).toBe(true)
    expect(isQuiet('Write', { file_path: '/p/a.md' })).toBe(false)
  })
})
