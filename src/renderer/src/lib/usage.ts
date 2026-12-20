import { AGENTS, AGENT_NAMES } from '@shared/chat'
import { addTokens, NO_TOKENS, usedTokens, type T3Bucket, type TokenUse, type UsageRow } from '@shared/usage'

/** When each of the last `n` days began, today last. Counted on the calendar, as some days have 23 or 25 hours. */
export function lastDays(n: number, now = Date.now()): number[] {
  return Array.from({ length: n }, (_, i) => {
    const day = new Date(now)
    day.setHours(0, 0, 0, 0)
    day.setDate(day.getDate() - (n - 1 - i))
    return day.getTime()
  })
}

export interface DayUse {
  ts: number
  requests: number
  tokens: TokenUse
}

/** A request counts on the day it was sent. */
export function perDay(rows: UsageRow[], days: number[]): DayUse[] {
  const list = days.map((ts): DayUse => ({ ts, requests: 0, tokens: NO_TOKENS }))
  for (const row of rows) {
    const day = list.findLast((d) => d.ts <= row.ts)
    if (!day) continue
    day.requests++
    day.tokens = addTokens(day.tokens, row.tokens)
  }
  return list
}

export function providerDays(rows: UsageRow[], days: number[], provider: (id: string) => string) {
  const groups = new Map<string, UsageRow[]>(AGENTS.map((id) => [id, []]))
  for (const row of rows) {
    const raw = provider(row.sessionId)
    const id = raw === 'codex' ? 'chatgpt' : raw
    if (!groups.has(id)) groups.set(id, [])
    groups.get(id)!.push(row)
  }
  return [...groups].map(([id, data]) => ({
    name: AGENT_NAMES[id as keyof typeof AGENT_NAMES] ?? id,
    values: perDay(data, days).map((d) => usedTokens(d.tokens)),
  }))
}

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })

export function estimatedCost(tokens: TokenUse): string {
  if (!tokens.pricedTokens || tokens.costUsd == null) return '—'
  const amount = tokens.costUsd > 0 && tokens.costUsd < 0.01 ? '<$0.01' : usd.format(tokens.costUsd)
  return tokens.pricedTokens < usedTokens(tokens) ? amount + '*' : amount
}

/** Use thread activity even when the last reply has no token measurements. */
export function perSession(rows: UsageRow[], updatedAt?: (id: string) => number, sort = 'recent'): { sessionId: string; requests: number; tokens: TokenUse }[] {
  const map = new Map<string, { sessionId: string; requests: number; tokens: TokenUse }>()
  const latest = new Map<string, number>()
  for (const { sessionId, tokens, ts } of rows) {
    if (!updatedAt) latest.set(sessionId, Math.max(latest.get(sessionId) ?? 0, ts))
    const known = map.get(sessionId)
    map.set(sessionId, { sessionId, requests: (known?.requests ?? 0) + 1, tokens: known ? addTokens(known.tokens, tokens) : tokens })
  }
  const activity = updatedAt ?? ((id: string) => latest.get(id)!)
  return [...map.values()].sort((a, b) =>
    (sort === 'cost' ? (b.tokens.costUsd ?? -1) - (a.tokens.costUsd ?? -1) : 0) ||
    activity(b.sessionId) - activity(a.sessionId)
  )
}

/** A round number that fits the highest bar within two steps. */
export function axisStep(most: number): number {
  for (let size = 1_000; ; size *= 10) for (const n of [1, 2, 2.5, 5]) if (n * size * 2 >= most) return n * size
}

export function usageTotals(buckets: T3Bucket[]) {
  const tokens = buckets.reduce((sum, b) => addTokens(sum, b.tokens), NO_TOKENS)
  const input = tokens.read + tokens.reused
  const sum = (key: 'cacheWrite' | 'thinking' | 'cost' | 'savings') => buckets.reduce((n, b) => n + (b[key] ?? 0), 0)
  return {
    tokens, total: usedTokens(tokens), cacheWrite: sum('cacheWrite'), thinking: sum('thinking'),
    cacheRate: input ? tokens.reused / input : null,
    cost: buckets.some((b) => b.cost !== null) ? sum('cost') : null,
    savings: buckets.some((b) => b.savings !== null) ? sum('savings') : null,
    partial: buckets.some((b) => b.partial || b.cost === null),
  }
}
