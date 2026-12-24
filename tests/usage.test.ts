import { describe, expect, it } from 'vitest'
import { priceReply } from '../src/main/pricing'
import { count, percent, tokenCount, whole } from '../src/renderer/src/lib/format'
import { axisStep, estimatedCost, formatModelName, lastDays, lastHours, perBucket, perProvider, perSession } from '../src/renderer/src/lib/usage'
import { sumTokens, usedTokens, windowFor } from '../src/shared/usage'
import { engine, helper, load, root, startHelper, store, useHome } from './home'
import { append, FakeTranscript } from './transcript'

useHome()
const tokens = (t: FakeTranscript) => store.entries(t.sessionId).map((e) => e.tokens)
const context = (t: FakeTranscript) => store.session(t.sessionId)!.context
const SOUP = [{ read: 1_500, written: 500, reused: 41_000 }, { read: 100, written: 50, reused: 22_000 }]
const soup = () => {
  const t = new FakeTranscript()
  t.ask('Add a soup page')
  t.reply('a', { read: 1_000, cached: 20_000, written: 300 }).reply('b', { read: 500, cached: 21_000, written: 200 })
  t.ask('Make it green')
  return t.reply('c', { read: 100, cached: 22_000, written: 50 })
}

describe('counting tokens', () => {
  it('counts each reply once, for the request it answers, until the session is deleted', async () => {
    const t = soup()
    await load(t)
    expect(tokens(t)).toEqual(SOUP)
    expect(context(t)).toMatchObject({ used: 22_150, size: 1_000_000, parts: [], compactAt: null })
    expect(store.sessionTokens(t.sessionId)).toBe(usedTokens(sumTokens(SOUP)))
    // Older messages were summarised, so the window has room again.
    await load(t.raw({ type: 'system', subtype: 'compact_boundary', compactMetadata: { trigger: 'auto', preTokens: 367_000, postTokens: 12_000 } }))
    expect(context(t)!.used).toBe(12_000)
    // The model is found in the saved state when nothing else names it.
    store.db.exec("UPDATE tokens SET model = NULL; DELETE FROM contexts; UPDATE sessions SET state = '{\"model\":\"gpt-6-astra\"}'")
    expect(store.usage().map((r) => r.models)).toEqual([['gpt-6-astra'], ['gpt-6-astra']])
    store.db.exec("UPDATE sessions SET state = ''")
    expect(store.usage().map((r) => r.models)).toEqual([undefined, undefined])
    store.deleteSession(t.sessionId)
    expect([store.usage(), store.sessionTokens(t.sessionId)]).toEqual([[], 0])
  })

  it('gives the same numbers however the file is cut up while it grows', async () => {
    const t = soup()
    for (let cut = 1; cut < t.records.length; cut++) {
      const copy = new FakeTranscript(`bbbbbbbb-0000-4000-8000-0000000000${String(cut).padStart(2, '0')}`)
      copy.records = t.records.slice(0, cut)
      const path = copy.save(root)
      await engine.scan()
      append(path, t.records.slice(cut))
      await engine.scan()
      expect(tokens(copy), `cut at ${cut}`).toEqual(SOUP)
    }
  })

  it('leaves out what Claude Code wrote itself, and knows when a reply has been read to its end', async () => {
    const t = new FakeTranscript()
    t.ask('Hello')
    await load(t.reply('x', { read: 900, written: 900 }, {}, '<synthetic>').say('No numbers here.'))
    expect([tokens(t), context(t)]).toEqual([[null], null])
    t.ask('Make soup')
    await load(t)
    const sent = store.entries(t.sessionId).at(-1)!.ts
    expect(store.hasReply(t.sessionId, sent)).toBe(false)
    await load(t.reply('a', { read: 1, written: 1 }))
    // The second is a later message that is not in the transcript yet.
    expect([sent, sent + 600_000].map((ts) => store.hasReply(t.sessionId, ts))).toEqual([true, false])
  })

  it('adds subagents to the request that started them, but not to the context window', async () => {
    const t = new FakeTranscript()
    t.ask('Check the links')
    startHelper(t.reply('a', { read: 1_000, written: 100 }))
    const path = helper(t, (agent, mark) => {
      agent.ask('Check', mark)
      agent.reply('s1', { read: 5_000, cached: 100, written: 400 }, mark)
    })
    await engine.scan()
    expect(tokens(t)).toEqual([{ read: 6_000, written: 500, reused: 100 }])
    expect(context(t)!.used).toBe(1_100)
    // The subagent's file is read again as a whole each time it grows.
    append(path, new FakeTranscript(t.sessionId).reply('s2', { read: 10, written: 1 }, { isSidechain: true, agentId: 'helper1' }).records)
    await engine.scan()
    expect(tokens(t)).toEqual([{ read: 6_010, written: 501, reused: 100 }])
  })

  it('counts a request once when a copy of its session holds it too', async () => {
    const t = soup()
    const copy = new FakeTranscript('cccccccc-0000-4000-8000-000000000001', '/work/shop', '2026-03-02T12:00:00Z')
    copy.ask('Now red')
    copy.reply('d', { read: 40, written: 4 })
    copy.records.unshift(...t.records.map((r) => ({ ...r, sessionId: copy.sessionId, forkedFrom: { sessionId: t.sessionId, messageUuid: r.uuid } })))
    await load(t, copy)
    expect(store.usage().map((r) => [r.sessionId === t.sessionId, r.tokens.read])).toEqual([[true, 1_500], [true, 100], [false, 40]])
    // One session's total leaves out what it copied, like the page does, but its timeline shows all of it.
    expect([store.sessionTokens(t.sessionId), store.sessionTokens(copy.sessionId)]).toEqual([usedTokens(sumTokens(SOUP)), 44])
    expect(tokens(copy)).toHaveLength(3)
  })

  it('remembers the window sizes Claude Code reports', () => {
    store.saveWindow('claude-opus-5-5', 500_000)
    expect(windowFor('claude-opus-5-5', store.windows())).toBe(500_000)
  })
})

describe('the Usage page', () => {
  const row = (sessionId: string, ts: number, read: number) => ({ sessionId, ts, tokens: { read, written: 0, reused: 5 } })
  const same = (id: string) => id

  it('puts each request on the day or in the hour it was sent', () => {
    const now = new Date(2026, 2, 30, 15).getTime()
    const days = lastDays(3, now)
    expect(days).toEqual([28, 29, 30].map((day) => new Date(2026, 2, day).getTime()))
    expect(perBucket([row('a', days[0]! - 1, 9), row('a', days[0]!, 1), row('a', days[2]! - 1, 2), row('b', now, 4)], days).map((d) => [d.requests, d.tokens.read])).toEqual([[1, 1], [1, 2], [1, 4]])
    const hours = lastHours(days[2]!)
    expect([hours.length, hours[0], hours[23]]).toEqual([24, days[2], new Date(2026, 2, 30, 23).getTime()])
    const rows = [row('claude', hours[5]! + 900_000, 10), row('chatgpt', hours[23]! + 3_540_000, 20), row('claude', hours[23]! + 3_600_000, 999)]
    expect(perBucket(rows, hours, true).flatMap((h, i) => (h.requests ? [[i, h.tokens.read]] : []))).toEqual([[5, 10], [23, 20]])
    expect(perProvider(rows, hours, same, true).map((s) => [s.id, s.values[5], s.values[23]])).toEqual([['claude', 15, 0], ['chatgpt', 0, 25]])
  })

  it('separates providers, treats Codex as ChatGPT and leaves out unused ones', () => {
    const rows = [row('codex', 1, 10), row('chatgpt', 1, 20), row('antigravity', 2, 5), row('claude', 1, 4)]
    expect(perProvider(rows, [1, 2], same).map((s) => s.values)).toEqual([[9, 0], [0, 10], [40, 0]])
    expect(perProvider(rows.slice(0, 1), [1], same).map((s) => s.id)).toEqual(['chatgpt'])
    expect(perProvider([], [1], same)).toEqual([])
  })

  it('lists sessions by last activity or by price, with unknown prices last', () => {
    expect(perSession([row('a', 1, 10), row('b', 2, 30), row('a', 3, 10)]).map((s) => [s.sessionId, s.requests, s.tokens.read])).toEqual([['a', 2, 20], ['b', 1, 30]])
    const rows = [row('unknown', 1, 999), ...[1, 2].map((costUsd) => ({ sessionId: String(costUsd), ts: 2, tokens: { read: 1, written: 0, reused: 0, pricedTokens: 1, costUsd } }))]
    const order = (sort?: string) => perSession(rows, (id) => (id === 'unknown' ? 5 : 4 - Number(id)), sort).map((s) => s.sessionId)
    expect([order(), order('cost')]).toEqual([['unknown', '1', '2'], ['2', '1', 'unknown']])
  })

  it('writes numbers and model names the short way', () => {
    expect([0, 950, 9_800, 182_400, 999_499, 999_600, 1_234_567, 12_400_000].map(tokenCount)).toEqual(['0', '950', '9.8k', '182k', '999k', '1M', '1.2M', '12M'])
    expect([whole(3_474_615), count(1_234_567, 'token')]).toEqual(['3,474,615', '1,234,567 tokens'])
    expect([0, 0.001, 0.5, 0.999, 1].map(percent)).toEqual(['0%', '1%', '50%', '99%', '100%'])
    for (const most of [0, 900, 41_000, 3_200_000]) expect(axisStep(most) * 2).toBeGreaterThanOrEqual(most)
    expect(['claude-sonnet-4-6', 'gpt-6.3-astra', 'gemini-4-hydrogen'].map(formatModelName)).toEqual(['Sonnet 4.6', 'GPT-6.3-Astra', 'Gemini 4 Hydrogen'])
  })
})

describe('session price estimates', () => {
  it('prices mixed models once per response and distinguishes hour-long cache writes', async () => {
    const t = new FakeTranscript()
    t.ask('Add a filter')
    t.reply('first', { read: 102, cached: 200, written: 30 }, {}, 'claude-sonnet-4-6')
    for (const { message } of t.records) if (message?.usage) message.usage.cache_creation = { ephemeral_1h_input_tokens: 60, ephemeral_5m_input_tokens: 40 }
    await load(t.reply('second', { read: 2, written: 10 }))
    const [row] = store.usage()
    expect(row).toMatchObject({ models: ['claude-sonnet-4-6', 'claude-opus-5-5'], tokens: { pricedTokens: 344 } })
    expect(row!.tokens.costUsd).toBeCloseTo((2 * 3 + 60 * 6 + 40 * 3.75 + 200 * 0.3 + 30 * 15 + 2 * 4 + 10 * 20) / 1e6, 10)
    expect(estimatedCost(row!.tokens)).toBe('<$0.01')
    expect(perSession([row!])[0]!.models).toEqual(row!.models)
  })

  it('marks the known subtotal when another request uses an unknown model, and applies long-context rates', async () => {
    const t = new FakeTranscript()
    t.ask('Write the docs')
    t.reply('a', { read: 2, written: 1000 })
    t.ask('Check the docs')
    await load(t.reply('b', { read: 200 }, {}, 'unknown-model'))
    const rows = store.usage()
    expect([rows[1]!, perSession(rows)[0]!, perSession(rows.slice(0, 1))[0]!].map((r) => estimatedCost(r.tokens))).toEqual(['—', '$0.02*', '$0.02'])
    const price = (model: string) => priceReply({ read: 100_000, reused: 200_000, written: 1000 }, model).costUsd
    expect(price('gpt-6.3-astra')).toBeCloseTo(1.82)
    expect(price('gemini-4-hydrogen-high')).toBeCloseTo(0.1725, 6)
  })
})
