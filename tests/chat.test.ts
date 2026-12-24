import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ClaudeAgent, chatArgs } from '../src/main/chat/claude'
import { ChatManager } from '../src/main/chat/manager'
import { withChats } from '../src/main/chat/pending'
import { finishStep, isQuiet, stepFor } from '../src/main/chat/steps'
import { folderName, sessionCwd } from '../src/main/chat/where'
import { pairTurns, type ChatEvent, type ChatModel, type ChatOptions, type ChatTurn } from '../src/shared/chat'
import { NO_PROJECT, type ProjectSummary, type SessionSummary } from '../src/shared/types'
import type { PlanLimits } from '../src/shared/usage'
import { dir, put, useHome } from './home'

const FAKE = join(import.meta.dirname, 'fixtures', 'fake-claude.mjs')
const AUTO: ChatOptions = { mode: 'auto', model: 'opus' }
const ASK: ChatOptions = { mode: 'ask', model: 'opus' }

let events: ChatEvent[]
let models: ChatModel[]
let limits: PlanLimits | null
let windows: Record<string, number>
let chats: ChatManager

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms))
const until = async (check: () => boolean) => {
  for (const end = Date.now() + 5_000; !check(); await pause(15)) if (Date.now() > end) throw new Error('Timed out')
}
const logged = () => readFileSync(join(dir, 'log.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l))
const runs = () => logged().filter((l) => l.args).map((l) => l.args as string[])
const sent = (type: string, subtype?: string) => logged().filter((l) => l.got?.type === type && (!subtype || l.got.request?.subtype === subtype)).map((l) => l.got)
const chat = (id: string) => chats.list().find((c) => c.sessionId === id)!
const turn = (id: string): ChatTurn => chat(id).turns.at(-1)!
const blocks = (id: string, type: string) => turn(id).blocks.filter((b) => b.type === type)
const place = () => ({ cwd: join(dir, 'potluck'), projectId: join(dir, 'potluck') })
const reach = (id: string, status: ChatTurn['status']) => until(() => turn(id).status === status)
/** A new chat whose first message has got as far as `status`. */
async function start(prompt = 'hello', options = AUTO, status: ChatTurn['status'] = 'done') {
  const id = chats.create(place(), prompt, [], options)
  await reach(id, status)
  return id
}
const open = (env = {}, hooks = {}) => {
  const agent = new ClaudeAgent(async () => ({ path: FAKE, env: { ...process.env, FAKE_LOG: join(dir, 'log.jsonl'), ...env } }))
  chats = new ChatManager({ claude: agent }, (e) => events.push(e), { models: (m) => (models = m), limits: (l) => (limits = l), window: (model, size) => (windows[model] = size), ...hooks })
}

useHome()
beforeEach(() => {
  put(join(dir, 'log.jsonl'), '')
  mkdirSync(join(dir, 'potluck', 'src'), { recursive: true })
  events = []
  models = []
  limits = null
  windows = {}
  open()
})
afterEach(() => chats.closeAll())

it('starts a new session under Buildlog’s own id, or continues one, in the mode and model picked', () => {
  const fresh = chatArgs({ cwd: '/p', sessionId: 'new-id', resume: false, options: { mode: 'ask', model: 'sonnet' } })
  expect(fresh).toEqual(expect.arrayContaining(['--session-id', 'new-id', '--permission-mode', 'default', '--model', 'sonnet', '--input-format', 'stream-json']))
  const resumed = chatArgs({ cwd: '/p', sessionId: 'old', resume: true, options: AUTO })
  expect(resumed).toEqual(expect.arrayContaining(['--resume', 'old', '--permission-mode', 'auto']))
  expect([fresh.includes('--resume'), fresh.includes('--dangerously-skip-permissions'), resumed.includes('--session-id')]).toEqual([false, false, false])
})

describe('letting go of a chat', () => {
  it('ends with its session when that is deleted, and does not come back', async () => {
    const id = await start()
    expect(chats.pids().size).toBe(1)
    events.length = 0
    chats.forget(id)
    expect([chats.starting(), chats.pids().size, withChats([], chats.starting())]).toEqual([[], 0, []])
    await pause(80)
    expect(events).toEqual([{ type: 'gone', sessionId: id, saved: false }])
  })

  it('is closed even when Claude was still starting', async () => {
    chats.forget(chats.create(place(), 'hello', [], AUTO))
    await pause(400)
    expect(chats.list()).toEqual([])
    expect(sent('user')).toEqual([])
  })

  it('happens after 15 quiet minutes, once its reply is saved', async () => {
    const real = globalThis.setTimeout
    let later: (() => void) | null = null
    globalThis.setTimeout = ((run: () => void, ms?: number) => {
      if (ms !== 15 * 60_000) return real(run, ms)
      later = run
      return real(() => {}, 0)
    }) as typeof setTimeout
    try {
      let saved = false
      open({}, { stored: () => saved })
      const id = await start()
      for (saved of [false, true]) {
        await until(() => later !== null)
        const run = later!
        later = null
        run()
        expect(chats.has(id)).toBe(!saved)
      }
      expect(events.at(-1)).toEqual({ type: 'gone', sessionId: id, saved: true })
    } finally {
      globalThis.setTimeout = real
    }
  })
})

describe('context and plan limits', () => {
  it('shows what fills the context window without a message for it, and grows while Claude works', async () => {
    const id = chats.create(place(), 'hello', [], AUTO)
    expect(chat(id).context).toBeNull()
    await until(() => !!chat(id).context?.parts.length)
    const fixed = [{ name: 'System tools', tokens: 8_000 }, { name: 'System prompt', tokens: 3_000 }]
    // Only what is really in the window, largest first.
    expect(chat(id).context).toMatchObject({ used: 22_000, size: 1_000_000, compactAt: 967_000, parts: [{ name: 'Messages', tokens: 11_000 }, ...fixed] })
    expect(windows).toEqual({ 'claude-opus-5-5': 1_000_000 })
    expect(sent('user')).toHaveLength(1)
    const seen = () => events.flatMap((e) => (e.type === 'chat' && e.chat.context ? [e.chat.context] : []))
    expect(seen().some((c) => c.used === 22_000)).toBe(true)
    events.length = 0
    await chats.send(id, 'more', [], AUTO)
    await reach(id, 'done')
    expect(seen().find((c) => c.used === 21_500)!.parts).toEqual([{ name: 'Messages', tokens: 10_500 }, ...fixed])
  })

  it('still shows the total with a Claude Code that does not know the question', async () => {
    open({ FAKE_OLD: '1' })
    const id = await start()
    await pause(80)
    expect(chat(id).context).toMatchObject({ used: 21_500, size: 1_000_000, compactAt: null, parts: [] })
  })

  it('passes on the plan limits that come with a reply', async () => {
    await start('limits please')
    expect(limits!.limits).toEqual([{ id: 'five_hour', name: '5-hour limit', used: 0.25, resets: 1_800_000_000_000 }, { id: 'seven_day', name: 'Weekly limit', used: 0.6, resets: 1_800_400_000_000 }])
  })
})

describe('a conversation', () => {
  it('streams the reply, then finishes, and learns the models on offer', async () => {
    const id = await start('hello there')
    expect(blocks(id, 'text')).toMatchObject([{ text: 'You said: hello there' }])
    expect(runs()[0]).toEqual(expect.arrayContaining(['--session-id', id]))
    expect(logged()[0].cwd).toMatch(/potluck$/)
    expect(models).toEqual([{ id: 'opus', name: 'Opus 9', description: 'Big' }])
    // The message is sent with Buildlog's id, so the transcript's request has the same one.
    expect(sent('user')[0].uuid).toBe(turn(id).id)
    expect(events.some((e) => e.type === 'turn')).toBe(true)
  })

  it('asks before an edit, hides the step until then, and shows the change once allowed', async () => {
    const id = await start('edit the name', ASK, 'waiting')
    const [ask] = blocks(id, 'ask')
    expect(ask).toMatchObject({ ask: { kind: 'tool', title: 'Allow Claude to edit this file?', detail: 'src/name.ts' } })
    expect(blocks(id, 'step')).toEqual([])
    chats.answer(id, ask!.id, { kind: 'allow', remember: true })
    await reach(id, 'done')
    expect(blocks(id, 'step')).toMatchObject([{ step: { kind: 'edit', label: 'Edited', detail: 'src/name.ts', status: 'done', additions: 1, deletions: 1 } }])
    expect(blocks(id, 'ask')).toMatchObject([{ outcome: 'allowed', reply: 'for this session' }])
    // "For this session" is never written to a settings file.
    expect(sent('control_response')[0].response.response).toMatchObject({ behavior: 'allow', updatedPermissions: [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }] })
  })

  it('leaves things as they are when you say no', async () => {
    const id = await start('edit the name', ASK, 'waiting')
    chats.answer(id, blocks(id, 'ask')[0]!.id, { kind: 'deny' })
    await reach(id, 'done')
    expect(blocks(id, 'ask')).toMatchObject([{ outcome: 'denied' }])
    expect(blocks(id, 'step')).toEqual([])
    expect(sent('control_response')[0].response.response.behavior).toBe('deny')
  })

  it('passes your choice back when Claude asks a question, and takes no other message until then', async () => {
    const id = await start('question please', AUTO, 'waiting')
    const [ask] = blocks(id, 'ask')
    expect(ask).toMatchObject({ ask: { kind: 'question', questions: [{ question: 'Tea or coffee?', options: [{ label: 'Tea' }, { label: 'Coffee' }] }] } })
    await expect(chats.send(id, 'another', [], AUTO)).rejects.toThrow('still working')
    chats.answer(id, ask!.id, { kind: 'answers', answers: { 'Tea or coffee?': 'Coffee' } })
    await reach(id, 'done')
    expect(turn(id).blocks.at(-1)).toMatchObject({ type: 'text', text: 'You picked Coffee.' })
  })

  it('stops when asked, and drops the question it was waiting on', async () => {
    const id = await start('stop me', ASK, 'waiting')
    chats.stop(id)
    await reach(id, 'stopped')
    expect(blocks(id, 'ask')).toMatchObject([{ outcome: 'withdrawn' }])
    expect(sent('control_request', 'interrupt')).toHaveLength(1)
  })

  it('hides keys it recognises, and shows what a command such as /cost says', async () => {
    const key = 'sk-ant-api03-abcdefghijklmnop'
    const id = await start('secret')
    expect(blocks(id, 'text')).toHaveLength(1)
    expect(JSON.stringify([turn(id), events])).not.toContain(key)
    expect(turn(await start('/cost')).blocks).toEqual([expect.objectContaining({ type: 'text', text: 'Total cost: $0.00' })])
  })

  it('says so when Claude Code ends unexpectedly, and starts again on the next message', async () => {
    const id = await start('crash now', AUTO, 'failed')
    expect(blocks(id, 'note')).toMatchObject([{ tone: 'error' }])
    await chats.send(id, 'are you back', [], AUTO)
    await reach(id, 'done')
    expect(runs()).toHaveLength(2)
    expect(runs()[1]).toEqual(expect.arrayContaining(['--resume', id]))
  })

  it('shows a new mode at once and passes it on, and says when one is not available', async () => {
    open({ FAKE_NO_AUTO: '1' })
    const id = await start()
    expect(turn(id).blocks[0]).toMatchObject({ type: 'note', text: 'Auto is not available here, so Claude works in Ask first mode.' })
    events = []
    const options: ChatOptions = { mode: 'plan', model: 'opus' }
    chats.setOptions(id, options)
    expect(events).toContainEqual(expect.objectContaining({ type: 'chat', chat: expect.objectContaining({ options }) }))
    await until(() => sent('control_request', 'set_permission_mode').length > 0)
    expect(sent('control_request', 'set_permission_mode')[0].request.mode).toBe('plan')
  })

  it('continues a saved session', async () => {
    await chats.send('saved-session', 'carry on', [], AUTO, place())
    await reach('saved-session', 'done')
    expect(runs()[0]).toEqual(expect.arrayContaining(['--resume', 'saved-session']))
    expect(runs()[0]).not.toContain('--session-id')
  })
})

it('finds the folder a session ran in from its transcript', () => {
  const cwd = '/Users/me/work/shop'
  const path = put(join(dir, 'projects', folderName(cwd), 'a.jsonl'), [{ type: 'summary' }, { cwd: `${cwd}/.claude/worktrees/x` }, { cwd }].map((r) => JSON.stringify(r)).join('\n'))
  expect(sessionCwd(path)).toBe(cwd)
  writeFileSync(path, JSON.stringify({ cwd: '/elsewhere' }))
  expect(sessionCwd(path)).toBe('/elsewhere')
  expect(sessionCwd(join(dir, 'missing.jsonl'))).toBeNull()
})

it('shows sessions not saved yet at the top of their project, until the stored one has been read', () => {
  const shop = { id: '/work/shop', name: 'shop', path: '/work/shop', updatedAt: 1, sessions: [{ id: 'old', projectId: '/work/shop', title: 'Old work', updatedAt: 1 } as SessionSummary] } as ProjectSummary
  const list = (sessionId: string, projectId: string, title: string, projects = [shop]) => withChats(projects, [{ sessionId, projectId, title, startedAt: 5, agent: 'claude' }])
  expect(list('new', '/work/shop', 'Add a reminder')[0]!.sessions).toMatchObject([{ id: 'new', title: 'Add a reminder', syncState: 'live', agent: 'claude', sourcePath: '' }, { id: 'old' }])
  expect(list('new', '/work/garden', 'Start').map((p) => p.name)).toEqual(['garden', 'shop'])
  expect(list('old', '/work/shop', 'x')[0]!.sessions).toHaveLength(1)
  expect(list('new', NO_PROJECT, '', [])).toMatchObject([{ name: NO_PROJECT, sessions: [{ title: 'New session' }] }])
})

it('pairs live turns with saved requests by id, then by the same words close in time, each once', () => {
  const at = (id: string, prompt: string, ts: number) => ({ id, prompt, ts })
  const pairs = pairTurns([at('a', 'Make a plan', 1_000), at('b', 'Make a plan', 60_000), at('c', 'Other', 70_000)], [at('b', 'Make a plan', 59_000), at('x', 'Other', 69_500), at('y', 'Make a plan', 61_000)])
  expect([pairs.get('b')?.id, pairs.get('c')?.id]).toEqual(['b', 'x'])
  expect(new Set([...pairs.values()].map((t) => t.id)).size).toBe(pairs.size)
})

describe('steps', () => {
  const step = (tool: string, input: object) => stepFor(tool, input as never, '/p')
  const finish = (tool: string, input: object, result: object, data?: object) => finishStep(step(tool, input), tool, input as never, result as never, data as never, '/p')

  it('describes each tool in plain words, with paths from the project folder', () => {
    expect(step('Read', { file_path: '/p/src/a.ts' })).toMatchObject({ kind: 'read', label: 'Read', detail: 'src/a.ts', status: 'running' })
    expect(step('Bash', { command: 'npm test\nnpm run build' })).toMatchObject({ kind: 'run', label: 'Ran', detail: 'npm test …' })
    expect(step('WebSearch', { query: 'shadcn' })).toMatchObject({ kind: 'web', detail: 'shadcn' })
    expect(step('mcp__figma__get_screenshot', {})).toMatchObject({ kind: 'tool', label: 'Used', detail: 'figma: get screenshot' })
    // Claude's own bookkeeping is left out.
    expect([isQuiet('TodoWrite', {}), isQuiet('Write', { file_path: '/Users/me/.claude/plans/a.md' }), isQuiet('Write', { file_path: '/p/a.md' })]).toEqual([true, true, false])
  })

  it('adds what came back: output, or the change with its diff', () => {
    expect(finish('Bash', { command: 'npm test' }, { content: 'ok' }, { stdout: '14 passed', stderr: '' })).toMatchObject({ status: 'done', output: '14 passed' })
    const file = { file_path: '/p/b.ts', content: 'a\nb\n' }
    expect(finish('Write', file, { content: 'File created' }, { type: 'create', filePath: '/p/b.ts', content: 'a\nb\n', structuredPatch: [] })).toMatchObject({ label: 'Created', detail: 'b.ts', additions: 2, deletions: 0 })
    expect(finish('Bash', { command: 'x' }, { content: 'not found', is_error: true })).toMatchObject({ status: 'error', output: 'not found' })
    expect(finish('Bash', { command: 'x' }, { content: "The user doesn't want to proceed with this tool use.", is_error: true })).toMatchObject({ status: 'denied', output: null })
  })
})
