import { addTokens, NO_TOKENS, usedTokens, type TokenUse, type UsageRow } from '@shared/usage'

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
