import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { codexSamples, t3Summary } from '../src/main/t3-usage'
import { usageTotals } from '../src/renderer/src/lib/usage'
import { usedTokens } from '../src/shared/usage'
import { dir, engine, put, store, useHome } from './home'

const save = (name: string, content: unknown) => put(join(dir, '.t3/userdata', name), content)
const json = (...records: unknown[]) => records.map((r) => JSON.stringify(r)).join('\n')
useHome()

describe('threads', () => {
  let db: DatabaseSync
  const native = 'a1b2c3d4-0000-4000-8000-000000000001'
  const now = '2026-12-18T12:00:00Z'
  const add = (table: string, ...values: (string | number | null)[]) => db.prepare(`INSERT INTO ${table} VALUES (${values.map(() => '?').join()})`).run(...values)
  const message = (id: string, role: string, text: string) => add('orchestration_v2_projection_messages', id + text, id, id, role, 0, now, now, JSON.stringify({ text }), text)
  function thread(id: string, provider: string, deleted: string | null = null) {
    add('orchestration_v2_projection_threads', id, 'Example', 'p', '{}', now, deleted)
    add('orchestration_v2_projection_runs', id, id, 'a', provider, 1, now, 'completed')
    message(id, 'user', 'Find the lighthouse')
  }
  const sessions = () => store.projects().flatMap((p) => p.sessions)

  beforeEach(() => {
    save('settings.json', '{}')
    db = new DatabaseSync(join(dir, '.t3/userdata/statev2.sqlite'))
    db.exec(`
      PRAGMA journal_mode=WAL;
      CREATE TABLE projection_projects(project_id, workspace_root, deleted_at);
      CREATE TABLE orchestration_v2_projection_threads(thread_id, title, project_id, payload_json, updated_at, deleted_at);
      CREATE TABLE orchestration_v2_projection_provider_threads(provider_thread_id, payload_json, thread_id, provider);
      CREATE TABLE orchestration_v2_projection_runs(run_id, thread_id, provider_thread_id, provider, ordinal, completed_at, status);
      CREATE TABLE orchestration_v2_projection_messages(message_id, thread_id, run_id, role, streaming, created_at, updated_at, payload_json, search_text);
      INSERT INTO projection_projects VALUES ('p','/work/demo',NULL);
      INSERT INTO orchestration_v2_projection_provider_threads VALUES ('a','{"nativeThreadRef":{"nativeId":"${native}"}}',NULL,NULL);`)
  })
  afterEach(() => db.close())

  it('imports only Codex and Antigravity messages, including WAL updates, and respects Buildlog deletion', async () => {
    for (const [id, provider] of [['c', 'codex'], ['a', 'antigravity'], ['other', 'claudeAgent']]) thread(id!, provider!)
    thread('gone', 'codex', now)
    message('c', 'assistant', 'Harbor')
    message('c', 'system', 'excluded')
    await engine.scan()
    expect(engine.status().errors).toEqual([])
    expect(sessions().map((s) => s.agent).sort()).toEqual(['antigravity', 'chatgpt'])
    const id = 't3:codex:c'
    expect(store.session(id)?.projectId).toBe('/work/demo')
    expect([store.search('Harbor').length, store.search('excluded').length]).toEqual([1, 0])
    message('c', 'user', 'Next request')
    message('c', 'assistant', 'Ocean')
    await engine.scan()
    await engine.scan()
    expect([store.entries(id).length, store.search('Ocean').length]).toEqual([2, 1])
    store.deleteSession(id)
    await engine.scan()
    expect(store.session(id)).toBeNull()
  })

  it('uses only linked Antigravity logs and keeps a single timeline with token counts', async () => {
    thread('a', 'antigravity')
    for (const id of [native, native.replace(/1$/, '2')]) save(`providers/antigravity/profile/antigravity-acp/brain/${id}/.system_generated/logs/transcript_full.jsonl`, json(
      { type: 'USER_INPUT', content: 'Native request', created_at: now }, { type: 'PLANNER_RESPONSE', content: 'Resolved', input_tokens: 42, created_at: now }))
    await engine.scan()
    expect([sessions().length, store.search('Resolved').length, store.usage()[0]?.tokens.read]).toEqual([1, 1, 42])
  })

  it('assigns Codex and native helper samples only once and refreshes when usage arrives later', async () => {
    thread('a', 'codex')
    await engine.scan()
    const tokens = () => store.entries('t3:codex:a')[0]?.tokens
    expect(tokens()).toBeNull()
    db.exec(`CREATE TABLE orchestration_v2_projection_subagents(thread_id, child_thread_id, provider, origin);
      INSERT INTO orchestration_v2_projection_subagents VALUES ('a','child','codex','provider_native');
      INSERT INTO orchestration_v2_projection_provider_threads VALUES ('b','{"nativeThreadRef":{"nativeId":"helper"}}','child','codex');`)
    const sample = (session: string) => [Date.parse(now) + 1000, 0, 0, 10, 20, 0, 3, 1, JSON.stringify(['codex', session, 'response'])]
    save('usage-scan-cache-v21.json', { version: 21, files: { log: { p: 'codex', r: [sample(native), sample('helper')] } } })
    await engine.scan()
    await engine.scan()
    expect(tokens()).toEqual({ read: 20, reused: 40, written: 6 })
  })

  it('is left alone when only a transcript changed, and an incompatible database stops nothing else', async () => {
    thread('c', 'codex')
    await engine.scan()
    thread('d', 'codex')
    await engine.scan([], false)
    expect(sessions()).toHaveLength(1)
    expect(sessions()[0]!.syncState).not.toBe('archived')
    await engine.scan()
    expect(sessions()).toHaveLength(2)
    db.exec('DROP TABLE orchestration_v2_projection_messages')
    await engine.scan()
    expect(engine.status().errors[0]).toMatch(/T3 Code/)
  })
})

describe('usage', () => {
  const summary = () => t3Summary(join(dir, '.t3/userdata'))
  const samples = () => codexSamples(join(dir, '.t3/userdata'))
  const tokens = (uncachedInputTokens: number, cachedInputTokens = 0, cacheCreationTokens = 0, outputTokens = 0, reasoningTokens = 0) => ({ uncachedInputTokens, cachedInputTokens, cacheCreationTokens, outputTokens, reasoningTokens })
  const bucket = (day: string, provider: string, totals: object, more = {}) => ({ day, provider, model: 'claude-opus-5-5', totals, ...more })
  const report = (sinceDay: string, untilDay: string, readAt: string, ...buckets: object[]) => ({ key: JSON.stringify(['UTC', sinceDay, untilDay, 'day', null]), summary: { readAt, timeZone: 'UTC', sinceDay, untilDay, buckets } })
  const saveReports = (...entries: object[]) => save('usage-summary-cache-v1.json', { version: 1, entries })

  it('counts cached input and cache writes once, with thinking already inside output', () => {
    const [since, until] = ['2026-12-01', '2026-12-20']
    saveReports(report(since, until, '2026-12-19T10:00:00Z'), report(since, until, '2026-12-20T10:00:00Z', bucket('2026-12-19', 'claude', tokens(15, 80, 5, 25, 10), { costUsd: 1.2, cacheSavingsUsd: 2 })))
    const totals = usageTotals(summary()!.buckets)
    expect(totals).toMatchObject({ total: 125, cacheRate: 0.8, thinking: 10, cacheWrite: 5, cost: 1.2, savings: 2 })
    expect(usedTokens(totals.tokens)).toBe(125)
  })

  it('replaces changed files, ignores unrelated journals and counts a sampled Codex response once', () => {
    const row = (ts: number) => [ts, 0, 0, 12, 50, 3, 8, 2, JSON.stringify(['codex', 'native', 'reply-' + ts])]
    const base = { version: 21, baseId: 'a', models: ['claude-opus-5-5'] }
    save('usage-scan-cache-v21.json', { ...base, files: { rollout: { p: 'codex', r: [row(1)] }, sample: { p: 'codex', r: [row(3)] } } })
    const delta = { ...base, models: ['gpt-6.3-astra'], files: { rollout: { p: 'codex', r: [row(2), row(3)] } } }
    save('usage-scan-cache-v21.json.changes', json(delta, { ...delta, baseId: 'b', files: { rollout: null } }))
    expect(samples().get('native')).toEqual([2, 3].map((ts) => ({ ts, model: 'gpt-6.3-astra', tokens: { read: 15, reused: 50, written: 8, pricedTokens: 73, costUsd: 466 / 1e6 } })))
  })

  it('splits the last day into hours from the scan cache and Antigravity’s logs', () => {
    saveReports(report('2026-12-19', '2026-12-20', '2026-12-20T18:00:00Z', bucket('2026-12-20', 'claude', tokens(10, 20, 0, 5))))
    const at = (time: string) => Date.parse(`2026-12-${time}:00Z`)
    save('usage-scan-cache-v21.json', { version: 21, baseId: 'a', models: ['claude-opus-5-5'], files: {
      c: { p: 'claude', r: [[at('20T03:15'), 0, 0, 10, 20, 0, 5, 0, 'k1'], [at('19T23:50'), 0, 0, 99, 0, 0, 0, 0, 'k0']] }, x: { p: 'codex', r: [[at('20T14:40'), 0, 0, 4, 6, 1, 3, 0, 'k2']] },
    } })
    const log = (input_tokens: number, cache_read_tokens: number) => save('providers/antigravity/sess-h/antigravity-acp/brain/11111111-1111-4111-8111-111111111111/.system_generated/logs/transcript.jsonl',
      { type: 'PLANNER_RESPONSE', created_at: '2026-12-20T05:10:00Z', model: 'gemini-4-hydrogen', input_tokens, output_tokens: 10, cache_read_tokens })
    log(40, 5)
    const hour = (n: number) => new Date(2026, 11, 20, n).getTime()
    expect(summary()!.dayHours).toMatchObject([
      { ts: hour(3), provider: 'claude', tokens: { read: 10, reused: 20, written: 5 } },
      { ts: hour(5), provider: 'antigravity', tokens: { read: 40, reused: 5, written: 10, pricedTokens: 55 } },
      { ts: hour(14), provider: 'codex', tokens: { read: 5, reused: 6, written: 3 } },
    ])
    log(1234, 0)
    expect(summary()!.dayHours![1]!.tokens.read).toBe(1234)
  })

  it('extends the latest 30 days from a cached 90-day report without repeating days', () => {
    const days = (...list: string[]) => list.map((day) => bucket(day, 'codex', tokens(1)))
    saveReports(report('2026-09-23', '2026-12-21', '2026-12-21T08:00:00Z', ...days('2026-09-23', '2026-12-19', '2026-12-20')), report('2026-11-22', '2026-12-21', '2026-12-21T09:00:00Z', ...days('2026-12-20')))
    expect(summary()!.since).toBe('2026-09-23')
    expect(summary()!.buckets.map((b) => b.day)).toEqual(['2026-09-23', '2026-12-20'])
  })

  it('counts the days before a short report from T3’s record of every reply', () => {
    saveReports(report('2026-12-19', '2026-12-20', '2026-12-20T18:00:00Z', bucket('2026-12-19', 'claude', tokens(7), { costUsd: 9 })))
    const reply = (day: string, key: string, model = 0) => [Date.parse(`${day}T12:00:00Z`), model, 0, 1_000_000, 1_000_000, 0, 100_000, 40_000, key]
    save('usage-scan-cache-v21.json', { version: 21, baseId: 'a', models: ['claude-opus-5-5', 'mystery'], files: {
      a: { p: 'claude', r: [reply('2026-12-19', 'in the report'), reply('2026-12-01', 'a'), reply('2026-12-01', 'b'), reply('2026-11-02', 'c', 1), reply('2026-09-21', 'too old')] },
    } })
    const { since, countedBefore, buckets } = summary()!
    expect([since, countedBefore]).toEqual(['2026-11-02', '2026-12-19'])
    expect(buckets.map((b) => [b.day, usedTokens(b.tokens), b.thinking, b.partial])).toEqual([['2026-12-01', 4_200_000, 80_000, false], ['2026-11-02', 2_100_000, 40_000, true], ['2026-12-19', 7, 0, false]])
    expect(buckets[0]!.cost).toBeCloseTo(2 * (4 + 0.2 + 2))
    expect(buckets[0]!.savings).toBeCloseTo(2 * 3.8)
  })

  it('is empty when T3 data is absent or incompatible', () => {
    expect(summary()).toBeNull()
    save('usage-summary-cache-v1.json', { version: 999, entries: [] })
    expect(summary()).toBeNull()
    expect(samples().size).toBe(0)
  })
})
