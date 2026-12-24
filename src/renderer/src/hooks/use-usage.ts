import { useEffect, useState } from 'react'
import { whileVisible } from '@/lib/visible'
import { AGENTS } from '@shared/chat'
import type { PlanLimits, ProviderLimits, UsageRow } from '@shared/usage'

const api = window.buildlog

/** Every request's tokens, read again as sessions change. */
export function useUsage() {
  const [state, setState] = useState<{ rows: UsageRow[] | null; error: string | null }>({ rows: null, error: null })
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null
    let stopped = false
    const load = () =>
      api.getUsage().then(
        (rows) => !stopped && setState({ rows, error: null }),
        (e: Error) => !stopped && setState((s) => ({ ...s, error: e.message })),
      )
    void load()
    // A live session changes many times a minute. Every few seconds is plenty here.
    const off = api.onChanged(() => {
      timer ??= setTimeout(() => {
        timer = null
        void load()
      }, 4_000)
    })
    return () => {
      stopped = true
      off()
      if (timer) clearTimeout(timer)
    }
  }, [])
  return state
}

/** `undefined` while it is being read, null when Claude Code has not said yet. */
export function usePlanLimits(): PlanLimits | null | undefined {
  const [limits, setLimits] = useState<PlanLimits | null | undefined>(undefined)
  useEffect(() => {
    void api.getPlanLimits().then((saved) => setLimits((now) => now ?? saved), () => setLimits((now) => now ?? null))
    return api.onPlanLimits(setLimits)
  }, [])
  return limits
}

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
