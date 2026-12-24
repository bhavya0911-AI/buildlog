import { priceReply } from './pricing'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { keep, stamp } from './keep'
import { findConversations, readConversation, type Conversation } from './sync/antigravity'
import { readLines } from './transcript/reader'
import { addTokens, usedTokens, type T3Bucket, type T3HourBucket, type T3Summary, type TokenUse } from '@shared/usage'

const count = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0
const amount = (n: unknown) => typeof n === 'number' && Number.isFinite(n) && n >= 0 ? n : null
const day = (s: unknown): s is string =>
  typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s))
const readAt = (entry: { summary?: { readAt: string } }) => Date.parse(entry.summary?.readAt ?? '')

/** The day and hour a moment falls on in a time zone, or here when the zone is not known. */
function hourIn(zone: string): (ts: number) => { day: string; hour: number } {
  const options: Intl.DateTimeFormatOptions = { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }
  let format: Intl.DateTimeFormat
  try {
    format = new Intl.DateTimeFormat('en-CA', { ...options, timeZone: zone })
  } catch {
    format = new Intl.DateTimeFormat('en-CA', options)
  }
  // Replies come close together, and no zone changes within a quarter of an hour.
  const known = new Map<number, { day: string; hour: number }>()
  return (ts) => {
    const quarter = Math.floor(ts / 900_000)
    let found = known.get(quarter)
    if (!found) {
      const at = Object.fromEntries(format.formatToParts(ts).map((p) => [p.type, p.value]))
      known.set(quarter, (found = { day: `${at.year}-${at.month}-${at.day}`, hour: Number(at.hour) % 24 }))
    }
    return found
  }
}

function localHourTs(dayText: string, hour: number): number {
  const [y, m, d] = dayText.split('-').map(Number)
  return new Date(y!, m! - 1, d!, hour).getTime()
}

// Only expose aggregate fields. A summary can also contain local paths and device identifiers.
export function t3Summary(dir: string): T3Summary | null {
  try {
    const cache = JSON.parse(readFileSync(join(dir, 'usage-summary-cache-v1.json'), 'utf8'))
    if (cache.version !== 1 || !Array.isArray(cache.entries)) return null
    const entries = [...cache.entries].sort((a, b) => readAt(b) - readAt(a))
    let result: T3Summary | undefined
    snapshots: for (const entry of entries) {
      const s = entry.summary
      let key
      try { key = JSON.parse(entry.key) } catch { continue }
      if (!Array.isArray(key)) continue
      const [, , , interval, filter] = key
      if (interval !== 'day' || filter != null || !s || !Array.isArray(s.buckets) ||
        !day(s.sinceDay) || !day(s.untilDay) || s.sinceDay > s.untilDay || typeof s.timeZone !== 'string' || !Number.isFinite(Date.parse(s.readAt))) continue
      // Extend the freshest snapshot only with contiguous earlier days in its own time zone.
      if (result && (s.timeZone !== result.zone || s.sinceDay >= result.since ||
        Date.parse(s.untilDay) + 86_400_000 < Date.parse(result.since))) continue
      const buckets: T3Bucket[] = []
      for (const b of s.buckets) {
        const t = b?.totals
        if (!day(b?.day) || typeof b.provider !== 'string' || typeof b.model !== 'string' || !t ||
          ![t.uncachedInputTokens, t.cachedInputTokens, t.cacheCreationTokens, t.outputTokens].every(count)) continue snapshots
        buckets.push({
          day: b.day, provider: b.provider, model: b.model,
          tokens: { read: t.uncachedInputTokens + t.cacheCreationTokens, reused: t.cachedInputTokens, written: t.outputTokens },
          cacheWrite: t.cacheCreationTokens, thinking: Math.min(t.outputTokens, count(t.reasoningTokens) ? t.reasoningTokens : 0),
          cost: amount(b.costUsd), savings: amount(b.cacheSavingsUsd), partial: b.unpricedRecords > 0,
        })
      }
      if (result) {
        const cutoff = result.since
        result.buckets = [...buckets.filter(b => b.day < cutoff && b.day >= s.sinceDay && b.day <= s.untilDay), ...result.buckets]
        result.since = s.sinceDay
        continue
      }
      result = { since: s.sinceDay, until: s.untilDay, at: Date.parse(s.readAt), zone: s.timeZone, buckets }
    }
    if (!result) return null
    const { dayHours, earlier } = t3Records(dir, result)
    if (dayHours.length) result.dayHours = dayHours
    if (earlier.length) {
      result.countedBefore = result.since
      result.since = earlier.reduce((first, b) => (b.day < first ? b.day : first), result.since)
      result.buckets = [...earlier, ...result.buckets]
    }
    return result
  } catch { /* T3 is absent, replacing the cache, or using another format. */ }
  return null
}

export interface Sample { ts: number; tokens: TokenUse; model?: string }

const CACHE = 'usage-scan-cache-v21.json'
const JOURNAL = `${CACHE}.changes`
const cacheStamp = (dir: string) => [dir, stamp(join(dir, CACHE)), stamp(join(dir, JOURNAL))]

/** Conversations Antigravity had inside T3 Code. */
export function t3Antigravity(dir: string): Conversation[] {
  const providers = join(dir, 'providers', 'antigravity')
  if (!existsSync(providers)) return []
  return findConversations(readdirSync(providers, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => ({ path: join(providers, e.name, 'antigravity-acp'), exists: true, source: 'T3 Code' })))
}

interface Reply { provider: string; ts: number; tokens: TokenUse; cacheWrite: number; thinking: number; model?: string; key: string }
const keepReplies = keep<Reply[]>()

// v21 rows use [time, model, session, input, cache read, cache write, output, reasoning, response key].
// The changes journal replaces whole file records. A rollout and a sample can share a response.
const replies = (dir: string): Reply[] => keepReplies(cacheStamp(dir), () => {
  const cache = JSON.parse(readFileSync(join(dir, CACHE), 'utf8'))
  if (cache.version !== 21) return []
  const files = new Map<string, { file: any; models: unknown[] }>()
  // Journal rows use the model table from their own record.
  const apply = (record: any) => {
    for (const [name, file] of Object.entries(record.files)) files.set(name, { file, models: record.models ?? [] })
  }
  apply(cache)
  if (existsSync(join(dir, JOURNAL))) {
    for (const line of readLines(join(dir, JOURNAL))) {
      const delta = line.trim() ? JSON.parse(line) : null
      if (delta?.version === 21 && delta.baseId === cache.baseId) apply(delta)
    }
  }
  const seen = new Set<string>()
  return [...files.values()].flatMap(({ file, models }) => (Array.isArray(file?.r) ? file.r : []).flatMap((row: unknown): Reply[] => {
    if (!Array.isArray(row)) return []
    const [ts, model, , input, reused, cacheWrite, written, thinking, key] = row
    if (![ts, input, reused, cacheWrite, written].every(count) || typeof key !== 'string' || seen.has(`${file.p}:${key}`)) return []
    seen.add(`${file.p}:${key}`)
    return [{ provider: file.p, ts, tokens: { read: input + cacheWrite, reused, written }, cacheWrite, thinking: Math.min(written, count(thinking) ? thinking : 0), model: typeof models[model] === 'string' ? models[model] : undefined, key }]
  }))
})

const conversationReplies = new Map<string, ReturnType<typeof keep<Reply[]>>>()

/** What Antigravity used in one conversation inside T3 Code. Its log is only read again when it changes. */
function repliesIn(c: Conversation): Reply[] {
  if (!conversationReplies.has(c.path)) conversationReplies.set(c.path, keep())
  return conversationReplies.get(c.path)!([c.size, c.mtimeMs], () => {
    try {
      const { entries, helper, tokens, models, firstTs } = readConversation(c)
      const used = !entries.length && helper && firstTs !== null ? [{ ts: firstTs, tokens, models }] : entries
      return used.map((e) => ({ provider: 'antigravity', ts: e.ts, tokens: e.tokens, cacheWrite: 0, thinking: 0, model: e.models?.[0], key: '' }))
    } catch {
      return [] // optional local ACP logs
    }
  })
}

const DAYS = 90
interface Records { dayHours: T3HourBucket[]; earlier: T3Bucket[] }
const keepRecords = keep<Records>()

/** From T3 Code's record of every reply: the last day by the hour, and the days before its snapshot, which can be as short as one day. */
function t3Records(dir: string, { since, until, zone }: T3Summary): Records {
  let conversations: Conversation[] = []
  try {
    conversations = t3Antigravity(dir)
  } catch { /* optional local ACP logs */ }
  return keepRecords([cacheStamp(dir), since, until, zone, conversations.map((c) => [c.path, c.size, c.mtimeMs])], () => {
    const hours = new Map<string, T3HourBucket>()
    const days = new Map<string, T3Bucket>()
    const hourOf = hourIn(zone)
    const first = new Date(Date.parse(until) - (DAYS - 1) * 86_400_000).toISOString().slice(0, 10)
    let kept: Reply[] = []
    try {
      kept = replies(dir).filter((r) => r.provider === 'claude' || r.provider === 'codex')
    } catch { /* another format */ }
    for (const { ts, provider, model = 'Unknown model', ...r } of [...kept, ...conversations.flatMap(repliesIn)]) {
      if (!usedTokens(r.tokens)) continue
      const { day, hour } = hourOf(ts)
      if (day === until) {
        const known = hours.get(`${provider}:${hour}`)
        hours.set(`${provider}:${hour}`, { ts: localHourTs(until, hour), provider, tokens: known ? addTokens(known.tokens, r.tokens) : r.tokens })
      }
      if (day < first || day >= since) continue
      // Antigravity's replies come with their price.
      const cost = (r.tokens.pricedTokens ? r.tokens : priceReply(r.tokens, model, r.cacheWrite)).costUsd ?? null
      const uncached = priceReply({ read: r.tokens.read + r.tokens.reused, reused: 0, written: r.tokens.written }, model, r.cacheWrite).costUsd ?? null
      const key = JSON.stringify([day, provider, model])
      const known = days.get(key) ?? { day, provider, model, tokens: { read: 0, reused: 0, written: 0 }, cacheWrite: 0, thinking: 0, cost: null, savings: null, partial: false }
      days.set(key, {
        ...known, tokens: addTokens(known.tokens, r.tokens), cacheWrite: known.cacheWrite + r.cacheWrite, thinking: known.thinking + r.thinking,
        cost: cost === null ? known.cost : (known.cost ?? 0) + cost, savings: cost === null || uncached === null ? known.savings : (known.savings ?? 0) + uncached - cost, partial: known.partial || cost === null || (r.tokens.pricedTokens ?? Infinity) < usedTokens(r.tokens),
      })
    }
    return { dayHours: [...hours.values()].sort((a, b) => a.ts - b.ts || a.provider.localeCompare(b.provider)), earlier: [...days.values()] }
  })
}

const keepSamples = keep<Map<string, Sample[]>>()

/** What Codex used in each of its threads. */
export function codexSamples(dir: string): Map<string, Sample[]> {
  try {
    return keepSamples(cacheStamp(dir), () => {
      const threads = new Map<string, Sample[]>()
      for (const { provider, ts, tokens, cacheWrite, model, key } of replies(dir)) {
        if (provider !== 'codex' || !key.startsWith('[')) continue
        const [kind, thread, response] = JSON.parse(key)
        if (kind !== 'codex' || typeof thread !== 'string' || !response) continue
        threads.set(thread, [...(threads.get(thread) ?? []), { ts, tokens: priceReply(tokens, model, cacheWrite), model }])
      }
      return threads
    })
  } catch {
    return new Map() // T3 is absent, replacing the cache, or using another format.
  }
}
