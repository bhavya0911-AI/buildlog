import { expect, it } from 'vitest'
import { baseTheme, isPanelTheme, knownTheme, THEMES, type EntrySummary } from '../src/shared/types'
import { middleTruncate } from '../src/renderer/src/lib/format'
import { roughTime, sessionFacts } from '../src/renderer/src/lib/session-facts'

const MIN = 60_000
const NOON = new Date(2026, 11, 12, 12).getTime()
const entry = (seq: number, at: number, minutes: number, more: Partial<EntrySummary> = {}) =>
  ({ seq, counted: true, rewound: false, ts: NOON + at * MIN, endTs: NOON + (at + minutes) * MIN, label: 'new', additions: 10, unresolvedErrorCount: 0, ...more }) as EntrySummary

it('counts requests, days, time spent, lines, errors and types', () => {
  for (const none of [[], [entry(1, 0, 1, { counted: false })]]) expect(sessionFacts(none)).toBeNull()
  // The second starts while the first is running, and the third is inside the second.
  expect(sessionFacts([entry(1, 0, 10), entry(2, 5, 10), entry(3, 6, 1), entry(4, 24 * 60, 5), entry(5, 24 * 60 + 60, 3, { counted: false })]))
    .toMatchObject({ requests: 4, days: 2, lines: 40, worked: 20 * MIN, from: NOON, to: NOON + (24 * 60 + 5) * MIN })
  // Lines and errors of rewound requests are left out.
  expect(sessionFacts([entry(1, 0, 1, { unresolvedErrorCount: 2 }), entry(2, 5, 1, { rewound: true, additions: 500, unresolvedErrorCount: 1 }), entry(3, 9, 1, { unresolvedErrorCount: 1 })]))
    .toMatchObject({ requests: 3, lines: 20, errors: 3, troubled: [1, 3] })
  expect(sessionFacts((['new', 'discussion', 'fixed', 'new'] as const).map((label, i) => entry(i + 1, i * 5, 1, { label })))!.mix)
    .toEqual([{ label: 'new', count: 2 }, { label: 'fixed', count: 1 }, { label: 'discussion', count: 1 }])
})

it('keeps times and names short', () => {
  expect([20_000, 57 * MIN, 60 * MIN, 125 * MIN, 31.4 * 60 * MIN].map(roughTime)).toEqual(['20 sec', '57 min', '1 h', '2 h 5 min', '31 h'])
  expect(middleTruncate('short.ts', 20)).toBe('short.ts')
  const long = middleTruncate('Q3 Board Deck — FINAL (revised) v12 [approved by legal].pdf', 28)
  expect(long.length).toBeLessThanOrEqual(28)
  expect(long).toMatch(/….*\.pdf$/)
  // An emoji made of several characters stays whole.
  expect(middleTruncate('👩🏽‍💻 Priya — enterprise-onboarding-notes.md', 20)).toMatch(/^👩🏽‍💻.*\.md$/)
})

it('builds every theme on a plain one, also those that were removed', () => {
  expect(THEMES.map(baseTheme)).toEqual(['system', 'light', 'dark', 'dark', 'light', 'dark'])
  expect(THEMES.filter(isPanelTheme)).toEqual(['daylight', 'tiles'])
  expect(['blueprint', 'pad', 'daylight', 'nonsense'].map(knownTheme)).toEqual(['dark', 'light', 'daylight', 'system'])
})
