import { appendFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Store } from '../src/main/db'
import { parseConversation, requestText } from '../src/main/sync/antigravity'
import { SyncEngine } from '../src/main/sync/engine'
import { NO_PROJECT } from '../src/shared/types'
import { shopSession, tempDir } from './transcript'

const GARDEN = 'a1b2c3d4-0000-4000-8000-000000000001'
const HELPER = 'a1b2c3d4-0000-4000-8000-000000000002'
const TERMINAL = 'a1b2c3d4-0000-4000-8000-000000000003'
const STRAY = 'a1b2c3d4-0000-4000-8000-000000000004'

let step = 0
const at = (minute: number) => new Date(Date.UTC(2026, 2, 14, 10, minute)).toISOString()
const user = (minute: number, text: string) => ({ step_index: step++, source: 'USER_EXPLICIT', type: 'USER_INPUT', status: 'DONE', created_at: at(minute), content: `<USER_REQUEST>\n${text}\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nThe current local time is: now.\n</ADDITIONAL_METADATA>` })
const reply = (minute: number, tokens: [number, number, number], extra: Record<string, unknown> = {}) => ({
  step_index: step++, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', created_at: at(minute), model: 'gemini-test-high', input_tokens: tokens[0], cache_read_tokens: tokens[1], output_tokens: tokens[2], ...extra,
})
const result = (minute: number, content: string, status = 'DONE') => ({ step_index: step++, source: 'MODEL', type: 'GENERIC', status, created_at: at(minute), content: `Created At: ${at(minute)}\nCompleted At: ${at(minute)}\n${content}` })
const lines = (records: object[]) => records.map((r) => JSON.stringify(r)).join('\n') + '\n'

const gardenRecords = () => [
  { step_index: step++, source: 'SYSTEM', type: 'SYSTEM_MESSAGE', status: 'DONE', created_at: at(0), content: 'Instructions.' },
  user(1, 'Add a watering schedule page to the garden planner'),
  reply(2, [1200, 0, 300], { thinking: 'Plan it.', tool_calls: [{ name: 'read_file', args: { Path: '/work/garden/src/app.ts' } }] }),
  result(2, 'export const app = 1'),
  reply(3, [400, 1200, 500], { tool_calls: [{ name: 'write_file', args: { Path: '/work/garden/src/watering.ts', Content: 'export const days = 3\nexport const hour = 7\n', Overwrite: false } }] }),
  result(3, 'Created file'),
  reply(4, [300, 1600, 200], { tool_calls: [{ name: 'run_command', args: { CommandLine: 'npm test', WaitMsBeforeAsync: 500 } }] }),
  result(5, 'Tests 4 passed (4)'),
  reply(6, [200, 1900, 150], { tool_calls: [{ name: 'invoke_subagent', args: { Role: 'Draw a watering can icon', TypeName: 'image-generator', Prompt: 'Draw it' } }] }),
  result(7, 'Done'),
  reply(8, [100, 2100, 120], { content: 'The watering schedule page is ready. It waters every 3 days at 7.' }),
]

function writeConversation(root: string, id: string, text: string) {
  const logs = join(root, 'brain', id, '.system_generated', 'logs')
  mkdirSync(logs, { recursive: true })
  writeFileSync(join(logs, 'transcript_full.jsonl'), text)
  return join(logs, 'transcript_full.jsonl')
}

function writeList(root: string, rows: { id: string; title: string; folder: string; parent: string }[]) {
  const db = new DatabaseSync(join(root, 'conversation_summaries.db'))
  db.exec("CREATE TABLE conversation_summaries (conversation_id text PRIMARY KEY, title text NOT NULL DEFAULT '', workspace_uris text NOT NULL, parent_conversation_id text NOT NULL DEFAULT '')")
  for (const r of rows) db.prepare('INSERT INTO conversation_summaries VALUES (?,?,?,?)').run(r.id, r.title, r.folder ? `["file://${r.folder}"]` : '', r.parent)
  db.close()
}

let dir: string
let app: string
let terminal: string
let store: Store
let engine: SyncEngine

beforeEach(() => {
  step = 0
  dir = tempDir()
  app = join(dir, '.gemini', 'antigravity')
  terminal = join(dir, '.gemini', 'antigravity-cli')
  store = new Store(join(dir, 'test.db'))
  engine = new SyncEngine(store, { home: dir, env: {}, autoSync: false })
})
afterEach(() => {
  engine.stop()
  store.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('reading an Antigravity conversation', () => {
  it('keeps only what you typed', () => {
    expect(requestText(user(0, 'Make it blue').content)).toBe('Make it blue')
    expect(requestText('Plain text <ADDITIONAL_METADATA>x</ADDITIONAL_METADATA>')).toBe('Plain text')
  })

  it('turns each message you sent into one request, with its files, commands and tokens', () => {
    const parsed = parseConversation(GARDEN, lines([...gardenRecords(), user(20, 'Now make the hour a setting'), reply(21, [500, 2300, 90], { tool_calls: [{ name: 'replace_file_content', args: { TargetFile: '/work/garden/src/watering.ts', ReplacementChunks: [{ TargetContent: 'export const hour = 7', ReplacementContent: 'export const hour = settings.hour' }] } }] }), result(21, 'Edited'), reply(22, [50, 2400, 40], { content: 'Done.' })]))
    expect(parsed.helper).toBe(false)
    expect(parsed.entries).toHaveLength(2)
    const [first, second] = parsed.entries
    expect(first).toMatchObject({ prompt: 'Add a watering schedule page to the garden planner', finished: true, texts: [{ text: 'The watering schedule page is ready. It waters every 3 days at 7.' }] })
    expect(first!.tokens).toEqual({ read: 2200, written: 1270, reused: 6800 })
    expect(first!.files).toMatchObject([{ path: '/work/garden/src/watering.ts', kind: 'created', additions: 2, deletions: 0 }])
    expect(first!.activities.map((a) => [a.kind, a.title, a.outcome])).toEqual([
      ['file', 'Read /work/garden/src/app.ts', 'ok'],
      ['test', 'npm test', 'ok'],
      ['agent', 'Draw a watering can icon', 'ok'],
    ])
    expect(second!.files).toMatchObject([{ kind: 'modified', additions: 1, deletions: 1 }])
    expect(parsed.meta.context).toMatchObject({ used: 2490, model: 'gemini-test-high' })
  })

  it('marks a request still waiting for a tool as not finished', () => {
    const parsed = parseConversation(GARDEN, lines([user(1, 'Run the tests'), reply(2, [10, 0, 5], { tool_calls: [{ name: 'run_command', args: { CommandLine: 'npm test' } }] })]))
    expect(parsed.entries[0]!.finished).toBe(false)
  })

  it('marks a request still thinking after your prompt or after a tool result as not finished', () => {
    const thinking = parseConversation(GARDEN, lines([user(1, 'Plan the menu')]))
    expect(thinking.entries[0]!.finished).toBe(false)

    const afterTool = parseConversation(GARDEN, lines([user(1, 'Run the tests'), reply(2, [10, 0, 5], { tool_calls: [{ name: 'run_command', args: { CommandLine: 'npm test' } }] }), result(3, 'ok')]))
    expect(afterTool.entries[0]!.finished).toBe(false)
  })

  it('knows a helper conversation by its missing requests', () => {
    const parsed = parseConversation(HELPER, lines([reply(1, [100, 0, 50]), result(1, 'ok'), reply(2, [20, 100, 10])]))
    expect(parsed.helper).toBe(true)
    expect(parsed.tokens).toEqual({ read: 120, written: 60, reused: 100 })
  })
})

describe('syncing Antigravity next to Claude Code', () => {
  it('shows conversations from the app and the terminal tool, with titles, folders and helpers', async () => {
    shopSession().save(join(dir, '.claude'))
    writeConversation(app, GARDEN, lines(gardenRecords()))
    writeConversation(app, HELPER, lines([reply(6, [700, 0, 300]), result(6, 'ok'), reply(7, [100, 700, 50])]))
    writeConversation(app, STRAY, lines([reply(9, [5, 0, 5])]))
    writeList(app, [
      { id: GARDEN, title: 'Watering schedule', folder: '/work/garden', parent: '' },
      { id: HELPER, title: '', folder: '', parent: GARDEN },
    ])
    writeConversation(terminal, TERMINAL, lines([user(30, 'Explain what this folder is for'), reply(31, [80, 0, 40], { content: 'It holds notes.' })]))
    await engine.scan()

    const projects = store.projects()
    const sessions = projects.flatMap((p) => p.sessions)
    expect(sessions.map((s) => [s.title, s.agent]).sort()).toEqual([
      ['Explain what this folder is for', 'antigravity'],
      ['Shop checkout', 'claude'],
      ['Watering schedule', 'antigravity'],
    ])
    expect(projects.find((p) => p.id === '/work/garden')!.sessions[0]).toMatchObject({ id: GARDEN, promptCount: 1, fileCount: 1 })
    expect(projects.find((p) => p.id === NO_PROJECT)!.sessions[0]!.id).toBe(TERMINAL)

    const [entry] = store.entries(GARDEN)
    expect(entry!.files[0]).toMatchObject({ displayPath: 'src/watering.ts', kind: 'created' })
    // The helper's tokens count toward the request that started it.
    expect(entry!.tokens).toEqual({ read: 3000, written: 1620, reused: 7500 })
    expect(store.usage().find((r) => r.sessionId === GARDEN)!.tokens.read).toBe(3000)
    expect(engine.status().roots.map((r) => [r.source, r.exists])).toContainEqual(['Antigravity terminal tool', true])
  })

  it('picks up new messages, and keeps conversations on the next scan', async () => {
    const path = writeConversation(app, GARDEN, lines(gardenRecords()))
    await engine.scan()
    expect(store.entries(GARDEN)).toHaveLength(1)
    appendFileSync(path, lines([user(40, 'Add a rain delay'), reply(41, [30, 2500, 20], { content: 'Added a rain delay.' })]))
    await engine.scan()
    await engine.scan()
    const entries = store.entries(GARDEN)
    expect(entries.map((e) => e.prompt)).toEqual(['Add a watering schedule page to the garden planner', 'Add a rain delay'])
    expect(store.projects()[0]!.sessions[0]!.syncState).not.toBe('archived')
  })

  it('reads conversations without Antigravity’s list, titled by the first request', async () => {
    writeConversation(app, GARDEN, lines(gardenRecords()))
    await engine.scan()
    expect(store.projects()[0]).toMatchObject({ id: NO_PROJECT })
    expect(store.projects()[0]!.sessions[0]!.title).toBe('Add a watering schedule page to the garden planner')
  })
})

describe('reordering while one app is shown', () => {
  it('keeps the hidden sessions where they were', async () => {
    const { keepHidden } = await import('../src/renderer/src/lib/reorder')
    expect(keepHidden(['a', 'B', 'c', 'D', 'e'], ['D', 'B'])).toEqual(['a', 'D', 'c', 'B', 'e'])
    expect(keepHidden(['a', 'b'], [])).toEqual([])
  })
})
