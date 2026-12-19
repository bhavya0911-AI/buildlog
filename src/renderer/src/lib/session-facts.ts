import { dayKey } from './format'
import { LABELS, type EntrySummary, type Label } from '@shared/types'

export interface SessionFacts {
  requests: number
  /** Days with at least one request. */
  days: number
  /** Lines added, leaving out requests that were rewound. */
  lines: number
  /** Time Claude spent on requests. Requests that overlap count once. */
  worked: number
  from: number
  to: number
  /** How many requests have each label, as in the filters. */
  mix: { label: Label; count: number }[]
  errors: number
  /** The requests those errors belong to. */
  troubled: number[]
}

/** The numbers a session is summed up with, or null when it has no requests yet. */
export function sessionFacts(entries: EntrySummary[]): SessionFacts | null {
  const requests = entries.filter((e) => e.counted)
  if (!requests.length) return null
  const kept = requests.filter((e) => !e.rewound)
  let worked = 0
  let until = 0
  for (const { ts, endTs } of [...requests].sort((a, b) => a.ts - b.ts)) {
    worked += Math.max(0, endTs - Math.max(ts, until))
    until = Math.max(until, endTs)
  }
  return {
    requests: requests.length,
    days: new Set(requests.map((e) => dayKey(e.ts))).size,
    lines: kept.reduce((n, e) => n + e.additions, 0),
    worked,
    from: Math.min(...requests.map((e) => e.ts)),
    to: until,
    mix: LABELS.map((label) => ({ label, count: requests.filter((e) => e.label === label).length })).filter((m) => m.count > 0),
    errors: kept.reduce((n, e) => n + e.unresolvedErrorCount, 0),
    troubled: kept.filter((e) => e.unresolvedErrorCount > 0).map((e) => e.seq),
  }
}

/** Short enough for a small tile: "40 sec", "57 min", "2 h 5 min", "31 h". */
export function roughTime(ms: number): string {
  const minutes = Math.round(ms / 60_000)
  if (minutes < 1) return `${Math.round(ms / 1_000)} sec`
  if (minutes < 60) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  return hours < 10 && minutes % 60 ? `${hours} h ${minutes % 60} min` : `${Math.round(minutes / 60)} h`
}
