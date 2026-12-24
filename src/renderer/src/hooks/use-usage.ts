import { useEffect, useState } from 'react'
import { whileVisible } from '@/lib/visible'
import { useLive } from './use-live'
import { AGENTS } from '@shared/chat'
import type { ProviderLimits } from '@shared/usage'

const api = window.buildlog

/** Every request's tokens, read again as sessions change. */
export const useUsage = () => useLive('usage', api.getUsage, { wait: 4_000 })

const LIMITS_EVERY = 5 * 60_000

/** Until the saved ones have been read. */
export const LIMITS_UNREAD: ProviderLimits = {}
/** The newer answer of each agent. */
const newest = (now: ProviderLimits, next: ProviderLimits): ProviderLimits => {
  const merged = { ...now }
  for (const id of AGENTS) if (next[id] && next[id].at >= (now[id]?.at ?? 0)) merged[id] = next[id]
  return merged
}

/** Every agent's limits: the last known ones at once, then newer ones while the window can be seen. */
export function useProviderLimits(): ProviderLimits {
  const [limits, setLimits] = useState<ProviderLimits>(LIMITS_UNREAD)
  useEffect(() => {
    const learn = (next: ProviderLimits) => setLimits((now) => newest(now, next))
    const load = () => void api.getProviderLimits().then(learn, () => {})
    const off = api.onProviderLimits(learn)
    load()
    const stop = whileVisible(load, LIMITS_EVERY)
    return () => {
      off()
      stop()
    }
  }, [])
  return limits
}
