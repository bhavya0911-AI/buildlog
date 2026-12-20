import { priceReply } from './pricing'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { readLines } from './transcript/reader'
import type { T3Bucket, T3Summary, TokenUse } from '@shared/usage'

const count = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0
const amount = (n: unknown) => typeof n === 'number' && Number.isFinite(n) && n >= 0 ? n : null
const day = (s: unknown): s is string =>
  typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s))
const readAt = (entry: { summary?: { readAt: string } }) => Date.parse(entry.summary?.readAt ?? '')

// Only expose aggregate fields. A summary can also contain local paths and device identifiers.
export function t3Summary(dir: string): T3Summary | null {
  try {
    const cache = JSON.parse(readFileSync(join(dir, 'usage-summary-cache-v1.json'), 'utf8'))
    if (cache.version !== 1 || !Array.isArray(cache.entries)) return null
    const entries = [...cache.entries].sort((a, b) => readAt(b) - readAt(a))
    for (const entry of entries) {
      const s = entry.summary
      const [, , , interval, filter] = JSON.parse(entry.key)
      if (interval !== 'day' || filter != null || !s || !Array.isArray(s.buckets) ||
        !day(s.sinceDay) || !day(s.untilDay) || s.sinceDay > s.untilDay || typeof s.timeZone !== 'string' || !Number.isFinite(Date.parse(s.readAt))) continue
      const buckets: T3Bucket[] = []
      for (const b of s.buckets) {
        const t = b.totals
        if (!day(b.day) || typeof b.provider !== 'string' || typeof b.model !== 'string' || !t ||
          ![t.uncachedInputTokens, t.cachedInputTokens, t.cacheCreationTokens, t.outputTokens].every(count)) return null
        buckets.push({
          day: b.day, provider: b.provider, model: b.model,
          tokens: { read: t.uncachedInputTokens + t.cacheCreationTokens, reused: t.cachedInputTokens, written: t.outputTokens },
          cacheWrite: t.cacheCreationTokens, thinking: Math.min(t.outputTokens, count(t.reasoningTokens) ? t.reasoningTokens : 0),
          cost: amount(b.costUsd), savings: amount(b.cacheSavingsUsd), partial: b.unpricedRecords > 0,
        })
      }
      return { since: s.sinceDay, until: s.untilDay, at: Date.parse(s.readAt), zone: s.timeZone, buckets }
    }
  } catch { /* T3 is absent, replacing the cache, or using another format. */ }
  return null
}

export interface Sample { ts: number; tokens: TokenUse }

// v21 rows use [time, model, session, input, cache read, cache write, output, reasoning, response key].
// The changes journal replaces whole file records. A rollout and a sample can share a response.
let previous: { key: string; samples: Map<string, Sample[]> } | undefined

export function codexSamples(dir: string): Map<string, Sample[]> {
  const path = join(dir, 'usage-scan-cache-v21.json')
  const result = new Map<string, Sample[]>()
  if (!existsSync(path)) return result
  try {
    const stamp = (file: string) => {
      const stat = statSync(file, { throwIfNoEntry: false })
      return stat && [stat.size, stat.mtimeMs, stat.ino]
    }
    const key = JSON.stringify([path, stamp(path), stamp(path + '.changes')])
    if (previous?.key === key) return previous.samples
    const cache = JSON.parse(readFileSync(path, 'utf8'))
    if (cache.version !== 21) return result
    const files = new Map<string, { file: any; models: string[] }>()
    // Journal rows use the model table from their own record.
    const apply = (record: typeof cache) => {
      for (const [name, file] of Object.entries(record.files)) files.set(name, { file, models: record.models ?? [] })
    }
    apply(cache)
    if (existsSync(path + '.changes')) {
      for (const line of readLines(path + '.changes')) {
        if (!line.trim()) continue
        const delta = JSON.parse(line)
        if (delta.version !== 21 || delta.baseId !== cache.baseId) continue
        apply(delta)
      }
    }
    const seen = new Set<string>()
    for (const { file, models } of files.values()) {
      if (file?.p !== 'codex' || !Array.isArray(file.r)) continue
      for (const row of file.r) {
        if (!Array.isArray(row)) continue
        const [ts, model, , input, reused, write, written, , key] = row
        if (![ts, input, reused, write, written].every(count) || typeof key !== 'string' || seen.has(key)) continue
        let ref
        try { ref = JSON.parse(key) } catch { continue }
        if (!Array.isArray(ref) || ref[0] !== 'codex' || typeof ref[1] !== 'string' || !ref[2]) continue
        seen.add(key)
        const list = result.get(ref[1]) ?? []
        list.push({ ts, tokens: priceReply({ read: input + write, reused, written }, models[model], write) })
        result.set(ref[1], list)
      }
    }
    previous = { key, samples: result }
  } catch { return new Map() }
  return result
}
