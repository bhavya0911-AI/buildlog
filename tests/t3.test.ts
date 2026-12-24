import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { Store } from '../src/main/db'
import { SyncEngine } from '../src/main/sync/engine'
import { tempDir } from './transcript'

let home: string
let db: DatabaseSync
let store: Store
let engine: SyncEngine
const native = 'a1b2c3d4-0000-4000-8000-000000000001'
const now = '2026-12-18T12:00:00Z'

beforeEach(() => {
  home = tempDir()
  const dir = join(home, '.t3', 'userdata')
  mkdirSync(dir, { recursive: true })
  db = new DatabaseSync(join(dir, 'statev2.sqlite'))
  db.exec(`
    PRAGMA journal_mode=WAL;
    CREATE TABLE projection_projects(project_id, workspace_root, deleted_at);
    CREATE TABLE orchestration_v2_projection_threads(thread_id, title, project_id, payload_json, updated_at, deleted_at);
    CREATE TABLE orchestration_v2_projection_provider_threads(provider_thread_id, payload_json);
    CREATE TABLE orchestration_v2_projection_runs(run_id, thread_id, provider_thread_id, provider, ordinal, completed_at, status);
    CREATE TABLE orchestration_v2_projection_messages(message_id, thread_id, run_id, role, streaming, created_at, updated_at, payload_json, search_text);
    INSERT INTO projection_projects VALUES ('p','/work/demo',NULL);
    INSERT INTO orchestration_v2_projection_provider_threads VALUES ('a','{"nativeThreadRef":{"nativeId":"${native}"}}');
  `)
  store = new Store(join(home, 'test.db'))
  engine = new SyncEngine(store, { home, env: {}, autoSync: false })
})
afterEach(() => {
  engine.stop()
  db.close()
  store.close()
  rmSync(home, { recursive: true, force: true })
})

function thread(id: string, provider: string, deleted: string | null = null) {
  db.prepare('INSERT INTO orchestration_v2_projection_threads VALUES (?,?,?,?,?,?)').run(id, 'Example', 'p', '{}', now, deleted)
  db.prepare('INSERT INTO orchestration_v2_projection_runs VALUES (?,?,?,?,?,?,?)').run(id, id, id, provider, 1, now, 'completed')
  message(id, 'user', 'Find the lighthouse')
}
function message(id: string, role: string, text: string) {
  db.prepare('INSERT INTO orchestration_v2_projection_messages VALUES (?,?,?,?,?,?,?,?,?)')
    .run(id + text, id, id, role, 0, now, now, JSON.stringify({ text }), text)
}

it('imports only T3 Codex and Antigravity messages, including WAL updates, and respects Buildlog deletion', async () => {
  thread('c', 'codex')
  thread('a', 'antigravity')
  thread('other', 'claudeAgent')
  thread('gone', 'codex', now)
  message('c', 'assistant', 'Harbor')
  message('c', 'system', 'excluded')
  await engine.scan()
  expect(engine.status().errors).toEqual([])
  expect(store.projects()[0]?.sessions.map((s) => s.agent).sort()).toEqual(['antigravity', 'chatgpt'])
  const id = 't3:codex:c'
  expect(store.session(id)?.projectId).toBe('/work/demo')
  expect(store.search('Harbor')).toHaveLength(1)
  expect(store.search('excluded')).toHaveLength(0)
  message('c', 'user', 'Next request')
  message('c', 'assistant', 'Ocean')
  await engine.scan()
  await engine.scan()
  expect(store.entries(id)).toHaveLength(2)
  expect(store.search('Ocean')).toHaveLength(1)
  store.deleteSession(id)
  await engine.scan()
  expect(store.session(id)).toBeNull()
})

it('uses only linked Antigravity logs and keeps a single timeline with token counts', async () => {
  thread('a', 'antigravity')
  for (const id of [native, native.replace(/1$/, '2')]) {
    const dir = join(home, '.t3/userdata/providers/antigravity/profile/antigravity-acp/brain', id, '.system_generated/logs')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'transcript_full.jsonl'), [
      { type: 'USER_INPUT', content: 'Native request', created_at: now },
      { type: 'PLANNER_RESPONSE', content: 'Resolved', input_tokens: 42, created_at: now },
    ].map((r) => JSON.stringify(r)).join('\n'))
  }
  await engine.scan()
  expect(store.projects()[0]?.sessions).toHaveLength(1)
  expect(store.search('Resolved')).toHaveLength(1)
  expect(store.usage()[0]?.tokens.read).toBe(42)
})

it('reports an incompatible database without interrupting other scans', async () => {
  db.exec('DROP TABLE orchestration_v2_projection_messages')
  await engine.scan()
  expect(engine.status().errors[0]).toMatch(/T3 Code/)
})

it('assigns Codex and native helper samples only once and refreshes when usage arrives later', async () => {
  thread('a', 'codex')
  await engine.scan()
  const id = 't3:codex:a'
  expect(store.entries(id)[0]?.tokens).toBeNull()
  db.exec(`
    CREATE TABLE orchestration_v2_projection_subagents(thread_id, child_thread_id, provider, origin);
    INSERT INTO orchestration_v2_projection_subagents VALUES ('a','child','codex','provider_native');
    ALTER TABLE orchestration_v2_projection_provider_threads ADD COLUMN thread_id;
    ALTER TABLE orchestration_v2_projection_provider_threads ADD COLUMN provider;
    INSERT INTO orchestration_v2_projection_provider_threads VALUES ('b','{"nativeThreadRef":{"nativeId":"helper"}}','child','codex');
  `)
  const sample = (session: string) => [Date.parse(now) + 1000, 0, 0, 10, 20, 0, 3, 1, JSON.stringify(['codex', session, 'response'])]
  writeFileSync(join(home, '.t3/userdata/usage-scan-cache-v21.json'), JSON.stringify({
    version: 21, files: { log: { p: 'codex', r: [sample(native), sample('helper')] } },
  }))
  await engine.scan()
  await engine.scan()
  expect(store.entries(id)[0]?.tokens).toEqual({ read: 20, reused: 40, written: 6 })
})

it('leaves T3 Code alone when only a transcript changed, and keeps what it knew', async () => {
  thread('c', 'codex')
  await engine.scan()
  thread('d', 'codex')
  await engine.scan([], false)
  expect(store.projects()[0]!.sessions).toHaveLength(1)
  expect(store.projects()[0]!.sessions[0]!.syncState).not.toBe('archived')
  await engine.scan()
  expect(store.projects()[0]!.sessions).toHaveLength(2)
})
