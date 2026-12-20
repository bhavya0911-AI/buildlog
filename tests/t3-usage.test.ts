import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { codexSamples, t3Summary } from '../src/main/t3-usage'
import { usageTotals } from '../src/renderer/src/lib/usage'
import { usedTokens } from '@shared/usage'
import { tempDir } from './transcript'

let dir: string
beforeEach(() => { dir = tempDir() })
afterEach(() => rmSync(dir, { recursive: true, force: true }))
const save = (name: string, obj: unknown) => writeFileSync(join(dir, name), JSON.stringify(obj))

it('counts cached input and cache writes once, with thinking already inside output', () => {
  const summary = {
    readAt: '2026-12-20T10:00:00Z', timeZone: 'UTC', sinceDay: '2026-12-01', untilDay: '2026-12-20',
    buckets: [{
      day: '2026-12-19', provider: 'claude', model: 'test', costUsd: 1.2, cacheSavingsUsd: 2,
      totals: { uncachedInputTokens: 15, cachedInputTokens: 80, cacheCreationTokens: 5, outputTokens: 25, reasoningTokens: 10 },
    }],
  }
  const key = JSON.stringify(['UTC', summary.sinceDay, summary.untilDay, 'day', null])
  save('usage-summary-cache-v1.json', { version: 1, entries: [
    { key, summary: { ...summary, readAt: '2026-12-19T10:00:00Z', buckets: [] } }, { key, summary },
  ] })
  const totals = usageTotals(t3Summary(dir)!.buckets)
  expect(totals).toMatchObject({ total: 125, cacheRate: 0.8, thinking: 10, cacheWrite: 5, cost: 1.2, savings: 2 })
  expect(usedTokens(totals.tokens)).toBe(125)
})

it('replaces changed files, ignores unrelated journals and counts a sampled Codex response once', () => {
  const row = (ts: number) => [ts, 0, 0, 12, 50, 3, 8, 2, JSON.stringify(['codex', 'native', 'reply-' + ts])]
  const name = 'usage-scan-cache-v21.json'
  const base = { version: 21, baseId: 'a', models: ['claude-opus-5-5'] }
  save(name, { ...base, files: { rollout: { p: 'codex', r: [row(1)] }, sample: { p: 'codex', r: [row(3)] } } })
  const delta = { ...base, models: ['gpt-6.3-astra'], files: { rollout: { p: 'codex', r: [row(2), row(3)] } } }
  writeFileSync(join(dir, name + '.changes'), [delta, { ...delta, baseId: 'b', files: { rollout: null } }].map((d) => JSON.stringify(d)).join('\n'))
  expect(codexSamples(dir).get('native')).toEqual([2, 3].map((ts) => ({ ts, tokens: { read: 15, reused: 50, written: 8, pricedTokens: 73, costUsd: 466 / 1e6 } })))
})

it('falls back to session usage when T3 data is absent or incompatible', () => {
  expect(t3Summary(dir)).toBeNull()
  save('usage-summary-cache-v1.json', { version: 999, entries: [] })
  expect(t3Summary(dir)).toBeNull()
  expect(codexSamples(dir).size).toBe(0)
})
