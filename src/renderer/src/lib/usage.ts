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

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })

export function estimatedCost(tokens: TokenUse): string {
  if (!tokens.pricedTokens || tokens.costUsd == null) return '—'
  const amount = tokens.costUsd > 0 && tokens.costUsd < 0.01 ? '<$0.01' : usd.format(tokens.costUsd)
  return tokens.pricedTokens < usedTokens(tokens) ? amount + '*' : amount
}

/** The session that used the most comes first. */
export function perSession(rows: UsageRow[]): { sessionId: string; requests: number; tokens: TokenUse }[] {
  const map = new Map<string, { sessionId: string; requests: number; tokens: TokenUse }>()
  for (const { sessionId, tokens } of rows) {
    const known = map.get(sessionId)
    map.set(sessionId, { sessionId, requests: (known?.requests ?? 0) + 1, tokens: known ? addTokens(known.tokens, tokens) : tokens })
  }
  return [...map.values()].sort((a, b) => usedTokens(b.tokens) - usedTokens(a.tokens))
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
