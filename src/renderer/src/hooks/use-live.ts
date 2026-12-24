import { useEffect, useRef, useState } from 'react'
import { errorText } from '@/lib/notify'
import { whileVisible } from '@/lib/visible'

interface LiveOptions<T> {
  /** Reads again when this changes, and keeps the last answer on screen meanwhile. */
  again?: unknown
  /** Which changed sessions matter here. An empty list means anything may have changed. */
  mine?: (ids: string[]) => boolean
  /** A live session changes many times a minute, so a change is read this much later, with those that came in between. */
  wait?: number
  /** Shows the first of several changes almost at once. */
  soon?: boolean
  /** Reads now and then while the window can be seen, too. */
  every?: number
  /** Keeps what did not change, so only the rest is drawn again. */
  merge?: (before: T | undefined, next: T) => T
}

/** What `load` gives, kept up to date. A new `key` starts from nothing. */
export function useLive<T>(key: string, load: () => Promise<T>, options: LiveOptions<T> = {}) {
  const [state, setState] = useState<{ key: string; data?: T; error: string | null }>({ key, error: null })
  const now = useRef({ load, ...options })
  now.current = { load, ...options }
  // Goes up with every change made here. An answer asked for before one is out of date, so it is skipped.
  const edits = useRef(0)
  const read = useRef(() => {})
  useEffect(() => {
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let last = 0
    read.current = () => {
      last = Date.now()
      const asked = edits.current
      const apply = (change: (data: T | undefined) => { data?: T; error: string | null }) => !stopped && asked === edits.current && setState((s) => {
        const before = s.key === key ? s.data : undefined
        const next = change(before)
        return s.key === key && next.data === s.data && next.error === s.error ? s : { key, ...next }
      })
      now.current.load().then(
        (data) => apply((before) => ({ data: now.current.merge ? now.current.merge(before, data) : data, error: null })),
        (e) => apply((data) => ({ data, error: errorText(e) })),
      )
    }
    read.current()
    const off = window.buildlog.onChanged((ids) => {
      const { mine, wait = 1_000, soon } = now.current
      if (mine && !mine(ids)) return
      timer ??= setTimeout(() => {
        timer = undefined
        read.current()
      }, soon ? Math.max(100, last + wait - Date.now()) : wait)
    })
    const slow = options.every ? whileVisible(() => read.current(), options.every) : undefined
    return () => {
      stopped = true
      clearTimeout(timer)
      off()
      slow?.()
    }
  }, [key, options.again, options.every])
  const { data, error } = state.key === key ? state : { data: undefined, error: null }
  return {
    data,
    error,
    reload: () => read.current(),
    /** Shows a change made here at once. */
    change: (edit: (data: T | undefined) => T | undefined) => {
      edits.current++
      setState((s) => ({ key, data: edit(s.key === key ? s.data : undefined), error: null }))
    },
  }
}
