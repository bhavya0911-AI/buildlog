import { appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { beforeEach, describe, expect, it } from 'vitest'
import { parseConversation, requestText } from '../src/main/sync/antigravity'
import { NO_PROJECT } from '../src/shared/types'
import { dir, engine, project, put, root, store, useHome } from './home'
import { shopSession } from './transcript'

const [GARDEN, HELPER, TERMINAL, STRAY] = [1, 2, 3, 4].map((n) => `a1b2c3d4-0000-4000-8000-00000000000${n}`) as [string, string, string, string]
const WATERING = '/work/garden/src/watering.ts'

let step = 0
const record = <T extends object>(minute: number, source: string, type: string, more: T) => ({ step_index: step++, source, type, status: 'DONE', created_at: new Date(Date.UTC(2026, 2, 14, 10, minute)).toISOString(), ...more })
const user = (minute: number, text: string) => record(minute, 'USER_EXPLICIT', 'USER_INPUT', { content: `<USER_REQUEST>\n${text}\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nThe current local time is: now.\n</ADDITIONAL_METADATA>` })
const reply = (minute: number, tokens: [number, number, number], extra: object = {}) => record(minute, 'MODEL', 'PLANNER_RESPONSE', { model: 'gemini-test-high', input_tokens: tokens[0], cache_read_tokens: tokens[1], output_tokens: tokens[2], ...extra })
const call = (minute: number, tokens: [number, number, number], name: string, args: object) => reply(minute, tokens, { tool_calls: [{ name, args }] })
const result = (minute: number, content: string) => record(minute, 'MODEL', 'GENERIC', { content: `Created At: x\nCompleted At: x\n${content}` })
const lines = (...records: object[]) => records.map((r) => JSON.stringify(r)).join('\n') + '\n'
const garden = () => [
  record(0, 'SYSTEM', 'SYSTEM_MESSAGE', { content: 'Instructions.' }),
  user(1, 'Add a watering schedule page to the garden planner'),
  call(2, [1200, 0, 300], 'read_file', { Path: '/work/garden/src/app.ts' }), result(2, 'export const app = 1'),
  call(3, [400, 1200, 500], 'write_file', { Path: WATERING, Content: 'export const days = 3\nexport const hour = 7\n', Overwrite: false }), result(3, 'Created file'),
  call(4, [300, 1600, 200], 'run_command', { CommandLine: 'npm test', WaitMsBeforeAsync: 500 }), result(5, 'Tests 4 passed (4)'),
  call(6, [200, 1900, 150], 'invoke_subagent', { Role: 'Draw a watering can icon', TypeName: 'image-generator', Prompt: 'Draw it' }), result(7, 'Done'),
  reply(8, [100, 2100, 120], { content: 'The watering schedule page is ready. It waters every 3 days at 7.' }),
]

useHome()
beforeEach(() => void (step = 0))
const save = (app: string, id: string, ...records: object[]) => put(join(dir, '.gemini', app, 'brain', id, '.system_generated/logs/transcript_full.jsonl'), lines(...records))

describe('reading an Antigravity conversation', () => {
  it('turns each message you sent into one request, with its files, commands and tokens', () => {
    expect(requestText(user(0, 'Make it blue').content)).toBe('Make it blue')
    expect(requestText('Plain text <ADDITIONAL_METADATA>x</ADDITIONAL_METADATA>')).toBe('Plain text')
    const edit = { TargetFile: WATERING, ReplacementChunks: [{ TargetContent: 'export const hour = 7', ReplacementContent: 'export const hour = settings.hour' }] }
    const parsed = parseConversation(GARDEN, lines(...garden(), user(20, 'Now make the hour a setting'), call(21, [500, 2300, 90], 'replace_file_content', edit), result(21, 'Edited'), reply(22, [50, 2400, 40], { content: 'Done.' })))
    expect(parsed).toMatchObject({ helper: false, meta: { context: { used: 2490, model: 'gemini-test-high' } } })
    expect(parsed.entries).toMatchObject([
      {
        prompt: 'Add a watering schedule page to the garden planner', finished: true, texts: [{ text: 'The watering schedule page is ready. It waters every 3 days at 7.' }], tokens: { read: 2200, written: 1270, reused: 6800 },
        files: [{ path: WATERING, kind: 'created', additions: 2, deletions: 0 }],
        activities: [{ kind: 'file', title: 'Read /work/garden/src/app.ts', outcome: 'ok' }, { kind: 'test', title: 'npm test', outcome: 'ok' }, { kind: 'agent', title: 'Draw a watering can icon', outcome: 'ok' }],
      },
      { files: [{ kind: 'modified', additions: 1, deletions: 1 }] },
    ])
  })

  it('knows a request that is not finished, and a helper conversation by its missing requests', () => {
    const test = call(2, [10, 0, 5], 'run_command', { CommandLine: 'npm test' })
    for (const after of [[], [test], [test, result(3, 'ok')]]) expect(parseConversation(GARDEN, lines(user(1, 'Run the tests'), ...after)).entries[0]!.finished).toBe(false)
    expect(parseConversation(HELPER, lines(reply(1, [100, 0, 50]), result(1, 'ok'), reply(2, [20, 100, 10])))).toMatchObject({ helper: true, tokens: { read: 120, written: 60, reused: 100 } })
  })
})

describe('syncing Antigravity next to Claude Code', () => {
  it('shows conversations from the app and the terminal tool, with titles, folders and helpers', async () => {
    shopSession().save(root)
    save('antigravity', GARDEN, ...garden())
    save('antigravity', HELPER, reply(6, [700, 0, 300]), result(6, 'ok'), reply(7, [100, 700, 50]))
    save('antigravity', STRAY, reply(9, [5, 0, 5]))
    save('antigravity-cli', TERMINAL, user(30, 'Explain what this folder is for'), reply(31, [80, 0, 40], { content: 'It holds notes.' }))
    const db = new DatabaseSync(join(dir, '.gemini/antigravity/conversation_summaries.db'))
    db.exec(`CREATE TABLE conversation_summaries (conversation_id text PRIMARY KEY, title text NOT NULL DEFAULT '', workspace_uris text NOT NULL, parent_conversation_id text NOT NULL DEFAULT '');
      INSERT INTO conversation_summaries VALUES ('${GARDEN}', 'Watering schedule', '["file:///work/garden"]', ''), ('${HELPER}', '', '', '${GARDEN}')`)
    db.close()
    await engine.scan()
    expect(store.projects().flatMap((p) => p.sessions.map((s) => `${s.agent}: ${s.title}`)).sort()).toEqual(['antigravity: Explain what this folder is for', 'antigravity: Watering schedule', 'claude: Shop checkout'])
    expect(project('/work/garden').sessions).toMatchObject([{ id: GARDEN, promptCount: 1, fileCount: 1 }])
    expect(project(NO_PROJECT).sessions).toMatchObject([{ id: TERMINAL }])
    // The helper's tokens count toward the request that started it.
    expect(store.entries(GARDEN)).toMatchObject([{ files: [{ displayPath: 'src/watering.ts', kind: 'created' }], tokens: { read: 3000, written: 1620, reused: 7500 } }])
    expect(store.usage().find((r) => r.sessionId === GARDEN)!.tokens.read).toBe(3000)
    expect(engine.status().roots.map((r) => [r.source, r.exists])).toContainEqual(['Antigravity terminal tool', true])
  })

  it('picks up new messages, also without Antigravity’s list', async () => {
    const path = save('antigravity', GARDEN, ...garden())
    await engine.scan()
    appendFileSync(path, lines(user(40, 'Add a rain delay'), reply(41, [30, 2500, 20], { content: 'Added a rain delay.' })))
    await engine.scan()
    await engine.scan()
    const first = 'Add a watering schedule page to the garden planner'
    expect(store.entries(GARDEN).map((e) => e.prompt)).toEqual([first, 'Add a rain delay'])
    expect(project(NO_PROJECT).sessions[0]!.title).toBe(first)
    expect(project(NO_PROJECT).sessions[0]!.syncState).not.toBe('archived')
  })
})
