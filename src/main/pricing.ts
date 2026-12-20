import { addTokens, usedTokens, type TokenUse } from '@shared/usage'

// Standard USD per million tokens from the local T3/LiteLLM rate snapshot, 2026-12-20.
// Bump PARSER_VERSION when changing prices so existing transcripts are repriced.
type Rate = [input: number, cached: number, output: number, write?: number, hour?: number]
const opus: Rate = [5, 0.5, 25, 6.25, 10]
const sonnet: Rate = [3, 0.3, 15, 3.75, 6]
const rates = new Map<string, Rate>([
  ['claude-opus-4-5', opus], ['claude-opus-4-6', opus], ['claude-opus-4-7', opus], ['claude-opus-4-8', opus],
  ['claude-sonnet-4-5', sonnet], ['claude-sonnet-4-6', sonnet],
  ['claude-haiku-4-5', [1, 0.1, 5, 1.25, 2]],
  ['claude-opus-5-5', [4, 0.2, 20, 5, 8]],
  ['claude-sonnet-5-5', [2, 0.1, 10, 2.5, 4]],
  ['claude-haiku-5-5', [0.1, 0.01, 0.5, 0.125, 0.2]],
  ['gemini-4-hydrogen', [1.5, 0.075, 7.5]],
  ['gpt-6.3-astra', [8, 0.4, 40, 10]],
  ['gpt-5.4', [2.5, 0.25, 15]],
  ['gpt-5.5', [5, 0.5, 30]],
])

export function priceReply(tokens: TokenUse, model: unknown, writes = 0, hourWrites = 0): TokenUse {
  if (typeof model !== 'string') return tokens
  const name = model.replace(/-\d{8}$/, '').replace(/-(?:low|medium|high|xhigh)$/, '')
  let rate = rates.get(name)
  if (!rate) return tokens
  const context = tokens.read + tokens.reused
  if (name === 'claude-haiku-5-5' && context > 100_000) rate = [0.5, 0.05, 2.5, 0.625, 1]
  if (name.startsWith('gpt-') && context > 272_000) {
    rate = [rate[0] * 2, rate[1] * 2, rate[2] * 1.5, rate[3] && rate[3] * 2]
  }
  const [input, cached, output, write, hour] = rate
  if ((writes && !write) || (hourWrites && !hour)) return tokens
  const cost = (tokens.read - writes) * input + tokens.reused * cached + tokens.written * output
    + (writes - hourWrites) * (write ?? 0) + hourWrites * (hour ?? 0)
  return { ...tokens, costUsd: cost / 1_000_000, pricedTokens: usedTokens(tokens) }
}

// Apply just the change when Claude streams another record for the same response.
export function accumulate(total: TokenUse, next: TokenUse, previous: TokenUse): TokenUse {
  return addTokens(total, {
    read: next.read - previous.read, written: next.written - previous.written, reused: next.reused - previous.reused,
    pricedTokens: (next.pricedTokens ?? 0) - (previous.pricedTokens ?? 0),
    costUsd: (next.costUsd ?? 0) - (previous.costUsd ?? 0),
  })
}
