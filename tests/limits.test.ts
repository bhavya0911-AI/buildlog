import { expect, it } from 'vitest'
import { antigravityLimits, claudeLimits, codexLimits, LimitReader } from '../src/main/limits'
import { mergeLimits, readLimits, type PlanLimits, type ProviderLimits } from '../src/shared/usage'
import { store, useHome } from './home'

const five = (used: number, resets: number | null) => ({ id: 'five_hour', name: '5-hour limit', used, resets })
const week = (used: number, resets: number | null) => ({ id: 'seven_day', name: 'Weekly limit', used, resets })
const when = '2026-12-20T12:00:00Z'
const ts = Date.parse(when)
const at = (n: number, ...limits: PlanLimits['limits']) => ({ at: n, limits })
useHome()

it('reads each provider’s own way of giving limits, and ignores what it cannot read', () => {
  // Claude counts to 100.
  expect(claudeLimits({ rate_limits: { five_hour: { utilization: 94, utilization_precise: 93.5, resets_at: when }, seven_day: { utilization: 50, resets_at: null }, seven_day_opus: null, extra_usage: { utilization: null } } }, 1)).toEqual(at(1, five(0.935, ts), week(0.5, null)))
  // Codex's windows are told apart by their length.
  const weekly = { usedPercent: 25, windowDurationMins: 10_080, resetsAt: ts / 1000 }
  expect(codexLimits({ rateLimits: { primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: ts / 1000 }, secondary: weekly } }, 1)).toEqual(at(1, five(1, ts), week(0.25, ts)))
  expect(codexLimits({ rateLimits: { primary: weekly, secondary: null } }, 1)).toEqual(at(1, week(0.25, ts)))
  // Antigravity says what is left. The fullest group counts.
  const group = (left: number, hours: number) => ({ buckets: [{ window: 'weekly', remaining_fraction: left, reset_time: when }, { window: '5h', remaining_fraction: hours, reset_time: when }] })
  expect(antigravityLimits({ command: { data: { groups: [group(0.75, 0.5), group(0.25, 1)] } } }, 1)).toEqual(at(1, five(0.5, ts), week(0.75, ts)))
  for (const read of [claudeLimits, codexLimits, antigravityLimits]) for (const odd of [undefined, null, {}, 'x']) expect(read(odd, 1)).toBeNull()
  for (const odd of [null, 'x', {}, { unifiedWindows: {} }, { unifiedWindows: { five_hour: { utilization: 'high' } } }]) expect(readLimits(odd, 1)).toBeNull()
})

it('saves each agent on its own, and keeps the week when a reply only mentions the 5 hours', () => {
  const next = readLimits({ rateLimitType: 'five_hour', utilization: 0.25, resetsAt: 100 }, 2)!
  expect(next).toEqual(at(2, five(0.25, 100_000)))
  expect(mergeLimits(at(1, five(0.1, ts), week(0.5, ts)), next)).toEqual(at(2, five(0.25, 100_000), week(0.5, ts)))
  expect([store.providerLimits(), store.limits()]).toEqual([{}, null])
  const all = { chatgpt: at(1, five(0.1, ts)), antigravity: at(1, five(0.2, ts)), claude: at(1, five(0.3, ts)) }
  for (const [id, one] of Object.entries(all)) store.saveProviderLimits({ [id]: one })
  expect(store.providerLimits()).toEqual(all)
  expect(store.limits()).toEqual(all.claude)
  expect(Object.keys(store.settings()).some((k) => k.includes('claude:'))).toBe(false)
})

it('asks only selected providers, once for quick repeats, and one that fails does not hold up the others', async () => {
  const told: ProviderLimits[] = []
  const asked: string[] = []
  const probe = (id: string, answer: () => PlanLimits | null) => async () => { asked.push(id); return answer() }
  const answer = at(1, five(0.1, ts))
  const reader = new LimitReader('/', (l) => told.push(l), { claude: probe('claude', () => { throw new Error('no') }), chatgpt: probe('chatgpt', () => null), antigravity: probe('antigravity', () => answer) })
  reader.refresh(true, [])
  expect(asked).toEqual([])
  reader.refresh(true, ['chatgpt'])
  expect(asked).toEqual(['chatgpt'])
  await new Promise((r) => setTimeout(r, 0))
  reader.refresh(true)
  reader.refresh()
  await new Promise((r) => setTimeout(r, 0))
  expect(asked.filter((id) => id === 'claude')).toHaveLength(1)
  expect(told).toEqual([{ antigravity: answer }])
})
