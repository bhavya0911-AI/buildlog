import { useCallback, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import { layOut, pick, topOf, type Group, type Piece } from '@/lib/rows'

/** What a list remembers while it is off the page, so it comes back to the same place. */
export interface RowMemory { heights: Map<string, number>; heading: number; /** Height taken for a row not drawn yet. Set once, so the list does not keep changing length. */ usual: number | null; anchor: { id: string; offset: number } | null }
export const rowMemory = (): RowMemory => ({ heights: new Map(), heading: 44, usual: null, anchor: null })

/** Drawn beyond each edge of the view, so scrolling does not outrun it. */
const BEYOND = 600

interface Options {
  scroller: RefObject<HTMLElement | null>
  /** Holds the rows, marked `data-placed={id}`, and the headings, marked `data-heading`. */
  list: RefObject<HTMLElement | null>
  groups: Group[]
  /** A first guess at a row's height. Real heights replace it as rows are drawn. */
  guess: number
  /** Drawn wherever they are, because they hold something that would be lost. */
  keep?: ReadonlySet<string>
  memory?: RowMemory
  /** What the list is sorted and filtered by. When that changes, a list you had scrolled into starts from its first row again. */
  order?: string
}
/** Room for a sticky heading above the first row. */
const ABOVE = 48
const NONE: ReadonlySet<string> = new Set()

/**
 * Keeps only the rows near the view on the page. Heights are measured as rows appear, and the row you are
 * looking at stays where it is while anything above it changes.
 */
export function useRows({ scroller, list, groups, guess, keep = NONE, memory, order }: Options) {
  const own = useRef<RowMemory | null>(null)
  const kept = memory ?? (own.current ??= rowMemory())
  const [view, setView] = useState({ from: 0, to: 1_600 })
  const [version, setVersion] = useState(0)

  const layout = useMemo(() => {
    if (kept.usual === null && kept.heights.size > 3) {
      let sum = 0
      for (const h of kept.heights.values()) sum += h
      kept.usual = sum / kept.heights.size
    }
    const usual = kept.usual ?? guess
    return layOut(groups, kept.heading, (id) => kept.heights.get(id) ?? usual)
    // `version` goes up whenever a measured height changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groups, guess, kept, version])
  const now = useRef(layout)
  now.current = layout
  // The row everything is held in place by has to be there to measure against.
  const pieces: Piece[] = useMemo(() => pick(layout, groups, view.from, view.to, kept.anchor ? new Set(keep).add(kept.anchor.id) : keep), [layout, groups, view, keep, kept])
  const ids = useRef(groups)
  ids.current = groups
  /** Where the list was when the anchor was last right. Anything else means someone has scrolled since. */
  const last = useRef(0)

  const look = useCallback(() => {
    const box = scroller.current
    if (!box || !list.current) return
    const start = list.current.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop
    const from = box.scrollTop - start
    const to = from + box.clientHeight
    setView((v) => {
      // Moved in steps, so most scrolling changes nothing here.
      if (v.from <= Math.max(0, from - BEYOND / 2) && v.to >= to + BEYOND / 2 && v.to - v.from < box.clientHeight + BEYOND * 4) return v
      return { from: Math.max(0, from - BEYOND), to: to + BEYOND }
    })
  }, [scroller, list])

  /** Remembers the first row in view and where it is. */
  const remember = useCallback(() => {
    const box = scroller.current
    if (!box || !list.current) return
    last.current = box.scrollTop
    if (box.scrollTop <= 0) {
      kept.anchor = null
      return
    }
    const area = box.getBoundingClientRect()
    for (const row of list.current.querySelectorAll<HTMLElement>('[data-placed]')) {
      const r = row.getBoundingClientRect()
      if (r.bottom <= area.top) continue
      if (r.top >= area.bottom) break
      kept.anchor = { id: row.dataset.placed!, offset: r.top - area.top }
      return
    }
    // Scrolled past everything drawn, so go by the numbers until the rows there are.
    const start = list.current.getBoundingClientRect().top - area.top
    kept.anchor = null
    now.current.groups.some((group, g) => {
      if (start + group.top + group.height <= 0) return false
      const row = group.rows.findLastIndex((top) => start + top <= 0)
      const id = ids.current[g]?.ids[Math.max(0, row)]
      if (id !== undefined) kept.anchor = { id, offset: start + group.rows[Math.max(0, row)]! }
      return true
    })
  }, [scroller, list, kept])

  const settle = useCallback(() => {
    const box = scroller.current
    if (!box || !list.current) return
    // A list that got shorter also moves the view, but that is not someone scrolling.
    const cut = last.current > box.scrollTop && box.scrollTop >= box.scrollHeight - box.clientHeight - 1
    if (box.scrollTop !== last.current && !cut) remember()
    let changed = false
    for (const row of list.current.querySelectorAll<HTMLElement>('[data-placed]')) {
      const height = row.getBoundingClientRect().height
      if (height > 0 && Math.abs((kept.heights.get(row.dataset.placed!) ?? -1) - height) > 0.5) {
        kept.heights.set(row.dataset.placed!, height)
        changed = true
      }
    }
    const heading = list.current.querySelector<HTMLElement>('[data-heading]')?.offsetHeight
    if (heading && heading !== kept.heading) {
      kept.heading = heading
      changed = true
    }
    const { anchor } = kept
    const row = anchor && list.current.querySelector<HTMLElement>(`[data-placed="${CSS.escape(anchor.id)}"]`)
    if (row) {
      const moved = row.getBoundingClientRect().top - box.getBoundingClientRect().top - anchor.offset
      if (Math.abs(moved) > 0.5) box.scrollTop += moved
      last.current = box.scrollTop
    }
    if (changed) setVersion((v) => v + 1)
    look()
  }, [scroller, list, kept, remember, look])

  // Back from another tab: go to where this was left, before anything is drawn.
  const returning = useRef(kept.anchor)
  useLayoutEffect(() => {
    const box = scroller.current
    const back = returning.current
    returning.current = null
    if (!box || !back) return
    const top = topOf(now.current, back.id)
    if (top === null) return
    box.scrollTop = list.current!.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop + top - back.offset
    last.current = box.scrollTop
    look()
  }, [scroller, list, look])

  const sorted = useRef(order)
  useLayoutEffect(() => {
    const box = scroller.current
    if (sorted.current === order || !box || !list.current) return
    sorted.current = order
    kept.anchor = null
    const above = list.current.getBoundingClientRect().top - box.getBoundingClientRect().top - ABOVE
    if (above < 0) {
      box.scrollTop += above
      const first = ids.current.find((g) => g.ids.length)?.ids[0]
      // Held by its first row, because the heights of the others may still be guesses.
      if (first !== undefined) kept.anchor = { id: first, offset: list.current.getBoundingClientRect().top - box.getBoundingClientRect().top + topOf(now.current, first)! }
    }
    last.current = box.scrollTop
  }, [order, scroller, list, kept])
  useLayoutEffect(settle)
  useLayoutEffect(() => {
    const box = scroller.current
    if (!box) return
    const resized = new ResizeObserver(settle)
    resized.observe(box)
    if (list.current) resized.observe(list.current)
    const scrolled = () => {
      remember()
      look()
    }
    box.addEventListener('scroll', scrolled, { passive: true })
    look()
    return () => {
      resized.disconnect()
      box.removeEventListener('scroll', scrolled)
    }
  }, [scroller, list, settle, look, remember])

  /** Puts a row on the page if it is not there, with the view at it. Returns its element. */
  const bring = useCallback((id: string, offset: number): HTMLElement | null => {
    const box = scroller.current
    const find = () => list.current?.querySelector<HTMLElement>(`[data-placed="${CSS.escape(id)}"]`) ?? null
    if (!box || !list.current) return null
    if (!find()) {
      const top = topOf(now.current, id)
      if (top === null) return null
      kept.anchor = { id, offset }
      flushSync(() => setView({ from: Math.max(0, top - BEYOND - offset), to: top + box.clientHeight + BEYOND }))
    }
    return find()
  }, [scroller, list, kept])

  return { pieces, bring, remember }
}
