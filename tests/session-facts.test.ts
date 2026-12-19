import { describe, expect, it } from 'vitest'
import { middleTruncate } from '../src/renderer/src/lib/format'
import { roughTime, sessionFacts } from '../src/renderer/src/lib/session-facts'
import { baseTheme, isPanelTheme, knownTheme, THEMES, type EntrySummary } from '@shared/types'

const MIN = 60_000
const NOON = new Date(2026, 11, 12, 12).getTime()
const entry = (seq: number, at: number, minutes: number, more: Partial<EntrySummary> = {}) =>
  ({ seq, counted: true, rewound: false, ts: NOON + at * MIN, endTs: NOON + (at + minutes) * MIN, label: 'new', additions: 10, unresolvedErrorCount: 0, ...more }) as EntrySummary

describe('session summary', () => {
  it('has nothing to say without a request', () => {
    expect(sessionFacts([])).toBeNull()
    expect(sessionFacts([entry(1, 0, 1, { counted: false })])).toBeNull()
  })

  it('counts requests, days and time spent', () => {
    const facts = sessionFacts([entry(1, 0, 10), entry(2, 5, 10), entry(3, 6, 1), entry(4, 24 * 60, 5), entry(5, 24 * 60 + 60, 3, { counted: false })])!
    expect(facts).toMatchObject({ requests: 4, days: 2, lines: 40 })
    // The second starts while the first is running, and the third is inside the second.
    expect(facts.worked).toBe(20 * MIN)
    expect(facts.from).toBe(NOON)
    expect(facts.to).toBe(NOON + (24 * 60 + 5) * MIN)
  })

  it('leaves the lines and errors of rewound requests out', () => {
    const facts = sessionFacts([entry(1, 0, 1, { unresolvedErrorCount: 2 }), entry(2, 5, 1, { rewound: true, additions: 500, unresolvedErrorCount: 1 }), entry(3, 9, 1, { unresolvedErrorCount: 1 })])!
    expect(facts).toMatchObject({ requests: 3, lines: 20, errors: 3, troubled: [1, 3] })
  })

  it('counts every type like the filters, and each request once in the bar', () => {
    const facts = sessionFacts([entry(1, 0, 1, { label: 'new' }), entry(2, 5, 1, { label: 'discussion' }), entry(3, 9, 1, { label: 'fixed' }), entry(4, 12, 1, { label: 'new' })])!
    expect(facts.mix).toEqual([{ label: 'new', count: 2 }, { label: 'fixed', count: 1 }, { label: 'discussion', count: 1 }])
  })

  it('keeps times short', () => {
    expect([20_000, 57 * MIN, 60 * MIN, 125 * MIN, 31.4 * 60 * MIN].map(roughTime)).toEqual(['20 sec', '57 min', '1 h', '2 h 5 min', '31 h'])
  })
})

describe('themes', () => {
  it('build on a plain theme', () => {
    expect(THEMES.map(baseTheme)).toEqual(['system', 'light', 'dark', 'dark', 'light', 'dark'])
    expect(THEMES.filter(isPanelTheme)).toEqual(['daylight', 'tiles'])
  })

  it('that were removed fall back to the plain one they were built on', () => {
    expect(['blueprint', 'pad', 'daylight', 'nonsense'].map(knownTheme)).toEqual(['dark', 'light', 'daylight', 'system'])
  })
})

describe('middleTruncate', () => {
  it('keeps short strings intact and preserves the file ending on long ones', () => {
    expect(middleTruncate('short.ts', 20)).toBe('short.ts')
    const out = middleTruncate('Q3 Board Deck — FINAL (revised) v12 [approved by legal].pdf', 28)
    expect(out.length).toBeLessThanOrEqual(28)
    expect(out).toContain('…')
    expect(out.endsWith('.pdf')).toBe(true)
  })

  it('does not split multi-codepoint emoji', () => {
    const out = middleTruncate('👩🏽‍💻 Priya — enterprise-onboarding-notes.md', 20)
    expect(out.startsWith('👩🏽‍💻')).toBe(true)
    expect(out.endsWith('.md')).toBe(true)
  })
})
