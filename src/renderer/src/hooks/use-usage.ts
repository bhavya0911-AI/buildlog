import { useEffect, useState } from 'react'
import type { PlanLimits, UsageRow } from '@shared/usage'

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
    // A live session changes many times a minute. Once a second is plenty here.
    const off = api.onChanged(() => {
      timer ??= setTimeout(() => {
        timer = null
        void load()
      }, 1_000)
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
