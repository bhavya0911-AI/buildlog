import { memo, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from 'react'
import { Counts } from '@/components/session/entry-details'
import { LABEL_META } from '@/lib/change-types'
import { count, date, dayKey, duration, requestTitle, time } from '@/lib/format'
import { cn } from '@/lib/utils'
import type { EntrySummary } from '@shared/types'

interface StripProps {
  entries: EntrySummary[]
  /** Ids that pass the current filter, or null when nothing is filtered. */
  matching: Set<string> | null
  activeId: string | null
  scroller: RefObject<HTMLDivElement | null>
  onJump: (id: string) => void
  /** Follows a drag: the request, and how far through it. */
  onScrub: (id: string, part: number) => void
  /** Called when rows are drawn without a scroll. */
  follower: RefObject<(() => void) | null>
}

/** Where a request starts below the top of the timeline, under the day that stays on screen. */
export const ROW_OFFSET = 40
const DRAG_FROM = 4
const CARD_WIDTH = 336
/** The card opens under the days, so they stay readable. */
const DAYS_HEIGHT = 26
const DAY_GAP = 10
const WIDEST_BAR = 18
/** Above this many bars the strip scrolls sideways, and only the bars near the view are drawn. */
const ALL_DRAWN = 160

const weight = (e: EntrySummary) => Math.log2(2 + e.additions + e.deletions + e.fileCount * 12 + e.commandCount * 3)
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n))

type Mark = 'trouble' | 'stopped' | 'release'
function markOf(entry: EntrySummary): Mark | null {
  if (entry.rewound) return null
  if (entry.status === 'failed' || entry.unresolvedErrorCount > 0) return 'trouble'
  if (entry.status === 'interrupted') return 'stopped'
  return entry.types.includes('release') ? 'release' : null
}
/** Shape as well as colour, so they can be told apart without seeing colour. */
const MARK: Record<Mark, string> = {
  trouble: 'size-1.25 rounded-full bg-destructive',
  stopped: 'h-0.5 w-1.75 rounded-full bg-muted-foreground',
  release: 'size-1.25 rotate-45 rounded-[1px] bg-tone-ship',
}

/** A map of the session: one bar per request, as tall as the work it caused. Press or drag to go there. */
export const SessionStrip = memo(function SessionStrip({ entries, matching, activeId, scroller, onJump, onScrub, follower }: StripProps) {
  const stripBox = useRef<HTMLDivElement>(null)
  const track = useRef<HTMLDivElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  /** Width of one bar. They are all the same, so where each one is follows from it. */
  const unit = useRef(0)
  const [range, setRange] = useState({ from: 0, to: ALL_DRAWN })
  const press = useRef<{ x: number; index: number; moved: boolean } | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const [card, setCard] = useState<{ index: number; left: number; top: number; compact: boolean } | null>(null)

  // "/compact" and friends are not requests. Their rows count as the request after them.
  // Newest on the left, in the same order as the timeline under it.
  const bars = useMemo(() => entries.filter((e) => e.counted || e.kind === 'shell').reverse(), [entries])
  const position = useMemo(() => {
    const map = new Map<string, number>()
    const last = bars.length - 1
    let next = 0
    for (const entry of entries) {
      map.set(entry.id, last - Math.min(next, last))
      if (entry === bars[last - next]) next++
    }
    return map
  }, [entries, bars])
  const days = useMemo(() => {
    const groups: { key: string; ts: number; entries: EntrySummary[] }[] = []
    for (const entry of bars) {
      const key = dayKey(entry.ts)
      if (groups.at(-1)?.key === key) groups.at(-1)!.entries.push(entry)
      else groups.push({ key, ts: entry.ts, entries: [entry] })
    }
    return groups
  }, [bars])
  /** Which day each bar is in, and the first bar of each day. */
  const places = useMemo(() => {
    const day = new Int32Array(bars.length)
    const starts: number[] = []
    let at = 0
    days.forEach((d, i) => {
      starts.push(at)
      day.fill(i, at, (at += d.entries.length))
    })
    return { day, starts }
  }, [bars, days])
  const barAt = useCallback((i: number) => ({ left: i * unit.current + places.day[i]! * DAY_GAP, width: unit.current }), [places])
  const tallest = useMemo(() => bars.reduce((most, e) => Math.max(most, weight(e)), 6), [bars])
  const current = (activeId ? position.get(activeId) : undefined) ?? 0
  const currentDay = bars[current] ? dayKey(bars[current].ts) : null

  /** Puts the frame around the requests on screen. Written straight to the page, so it keeps up with scrolling. */
  const follow = useCallback(() => {
    const box = scroller.current
    const el = frame.current
    if (!box || !el || !unit.current) return
    const rows = box.querySelectorAll<HTMLElement>('[data-entry]')
    const area = box.getBoundingClientRect()
    const at = (y: number) => {
      let low = 0
      let high = rows.length - 1
      while (low < high) {
        const mid = (low + high) >> 1
        if (rows[mid]!.getBoundingClientRect().bottom <= y) low = mid + 1
        else high = mid
      }
      const row = rows[low]
      const index = row && position.get(row.dataset.entry!)
      if (index === undefined) return null
      const { top, height } = row!.getBoundingClientRect()
      const bar = barAt(index)
      return { index, x: bar.left + bar.width * clamp((y - top) / height, 0, 1) }
    }
    const from = at(area.top + ROW_OFFSET + 1)
    const to = at(area.bottom)
    el.hidden = !from || !to
    if (!from || !to) return
    el.style.transform = `translateX(${from.x - 3}px)`
    el.style.width = `${Math.max(4, to.x - from.x) + 6}px`
    track.current?.querySelectorAll<HTMLElement>('[data-bar]').forEach((bar) => {
      const i = Number(bar.dataset.index)
      bar.toggleAttribute('data-view', i >= from.index && i <= to.index)
    })
  }, [scroller, position, barAt])
  useEffect(() => {
    follower.current = follow
    return () => { follower.current = null }
  }, [follower, follow])
  useEffect(follow, [follow, range])

  // Not a layout effect: the timeline comes after the strip, so it is not on the page yet at that point.
  useEffect(() => {
    const el = track.current
    const box = scroller.current
    if (!el || !box) return
    const measure = () => {
      unit.current = clamp((el.getBoundingClientRect().width - (days.length - 1) * DAY_GAP) / bars.length, 0, WIDEST_BAR)
      look()
      follow()
    }
    // In steps, so most sideways scrolling draws nothing new.
    const look = () => {
      const side = stripBox.current
      if (!side || bars.length <= ALL_DRAWN || !unit.current) return
      const near = (x: number) => {
        let low = 0
        let high = bars.length - 1
        while (low < high) {
          const mid = (low + high) >> 1
          if (barAt(mid).left + unit.current < x) low = mid + 1
          else high = mid
        }
        return low
      }
      const from = Math.floor(near(side.scrollLeft - 200) / 40) * 40
      const to = Math.ceil((near(side.scrollLeft + side.clientWidth + 200) + 1) / 40) * 40
      setRange((r) => (r.from === from && r.to === to ? r : { from, to }))
    }
    measure()
    const side = stripBox.current
    side?.addEventListener('scroll', look, { passive: true })
    // Opening a request or filtering changes what fits on screen without a scroll.
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    observer.observe(box)
    if (box.firstElementChild) observer.observe(box.firstElementChild)
    box.addEventListener('scroll', follow, { passive: true })
    return () => {
      observer.disconnect()
      side?.removeEventListener('scroll', look)
      box.removeEventListener('scroll', follow)
    }
  }, [scroller, follow, days, bars, barAt])
  useEffect(() => () => clearTimeout(timer.current), [])

  /** The bar under the pointer, or the closest one that passes the filter. */
  const point = (clientX: number, filtered: boolean) => {
    const x = clientX - track.current!.getBoundingClientRect().left
    let index = 0
    let best = Infinity
    bars.forEach((entry, i) => {
      if (filtered && matching && !matching.has(entry.id)) return
      const bar = barAt(i)
      const away = Math.max(bar.left - x, x - bar.left - bar.width, 0)
      if (away < best) [best, index] = [away, i]
    })
    const bar = barAt(index)
    return { index, part: clamp((x - bar.left) / bar.width, 0, 0.999), middle: bar.left + bar.width / 2 }
  }
  const show = (clientX: number, compact: boolean) => {
    const { index, middle } = point(clientX, compact)
    const t = track.current!.getBoundingClientRect()
    const box = stripBox.current!.getBoundingClientRect()
    const next = { index, compact, left: box.left + clamp(t.left + middle - box.left - CARD_WIDTH / 2, 0, Math.max(0, box.width - CARD_WIDTH)), top: t.bottom + DAYS_HEIGHT }
    setCard((now) => (now?.index === index && now.compact === compact ? now : next))
  }
  const hide = () => {
    clearTimeout(timer.current)
    timer.current = undefined
    setCard(null)
  }

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || press.current || !unit.current) return
    event.currentTarget.setPointerCapture(event.pointerId)
    const { index } = point(event.clientX, false)
    press.current = { x: event.clientX, index, moved: false }
    hide()
    // A bar outside the filter clears it, but only once this turns out not to be a drag.
    const { id } = bars[index]!
    if (!matching || matching.has(id)) onJump(id)
  }
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!unit.current) return
    const pressed = press.current
    if (pressed) {
      if (!pressed.moved && Math.abs(event.clientX - pressed.x) < DRAG_FROM) return
      pressed.moved = true
      const { index, part } = point(event.clientX, true)
      onScrub(bars[index]!.id, part)
      show(event.clientX, true)
      return
    }
    if (event.pointerType === 'touch') return
    // Wait a moment before the first card, so crossing the strip does not flash one. After that, no delay.
    if (card) return show(event.clientX, false)
    const x = event.clientX
    clearTimeout(timer.current)
    timer.current = setTimeout(() => track.current && show(x, false), 90)
  }
  const onPointerUp = () => {
    const pressed = press.current
    press.current = null
    if (!pressed) return
    if (pressed.moved) return hide()
    const { id } = bars[pressed.index]!
    if (matching && !matching.has(id)) onJump(id)
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return
    const open = bars.map((e, i) => (!matching || matching.has(e.id) ? i : -1)).filter((i) => i >= 0)
    const next = {
      ArrowRight: open.find((i) => i > current),
      ArrowUp: open.find((i) => i > current),
      ArrowLeft: open.findLast((i) => i < current),
      ArrowDown: open.findLast((i) => i < current),
      Home: open[0],
      End: open.at(-1),
    }[event.key]
    if (next === undefined) return
    event.preventDefault()
    event.stopPropagation()
    onJump(bars[next]!.id)
  }

  const share = (n: number) => ({ flex: `${n} 1 0`, maxWidth: n * WIDEST_BAR })
  const shown = card && bars[card.index]
  const now = bars[current]

  return (
    <div className="relative flex flex-col">
      {/* Room around the track so the view frame overhang, drop shadow, and focus ring are not clipped by overflow-x-auto. */}
      <div ref={stripBox} className="no-scrollbar -mx-3 -my-2 overflow-x-auto py-2">
        <div className="px-3" style={bars.length > ALL_DRAWN ? { minWidth: bars.length * 5 + 24 } : undefined}>
          <div
            ref={track}
        role="slider"
        tabIndex={0}
        aria-label="Position in the timeline"
        aria-valuemin={1}
        aria-valuemax={bars.length}
        aria-valuenow={current + 1}
        aria-valuetext={now && `Request ${now.seq}, ${date(now.ts)}, ${time(now.ts)}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => {
          press.current = null
          hide()
        }}
        onPointerLeave={() => !press.current && hide()}
        onKeyDown={onKeyDown}
        className={cn('relative flex h-11.5 touch-none gap-2.5 rounded-md outline-none select-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4 focus-visible:ring-offset-background', card?.compact && 'cursor-ew-resize')}
      >
        <div ref={frame} data-strip-frame aria-hidden hidden className="absolute top-0 left-0 h-10 rounded-md bg-foreground/7 inset-ring inset-ring-foreground/20" />
        {days.map((day, d) => {
          const start = places.starts[d]!
          const size = day.entries.length
          const from = bars.length > ALL_DRAWN ? clamp(range.from - start, 0, size) : 0
          const to = bars.length > ALL_DRAWN ? clamp(range.to - start, from, size) : size
          return (
          <div key={day.key} className="flex min-w-0" style={share(size)}>
            {from > 0 && <div style={{ flex: `${from} 1 0` }} />}
            {day.entries.slice(from, to).map((entry, i) => {
              const { bar, text } = LABEL_META[entry.label]
              const working = entry.status === 'working'
              const mark = markOf(entry)
              const out = matching !== null && !matching.has(entry.id)
              return (
                <div key={entry.id} data-bar={entry.id} data-index={start + from + i} className="group/bar relative flex min-w-0 flex-1 flex-col items-center">
                  <span className="flex h-10 w-full flex-col items-center justify-end py-1">
                    <span
                      className={cn(
                        'w-[max(1.5px,100%-2px)] rounded-[2px] transition-[height] duration-300 ease-out',
                        working ? 'animate-breathe bg-tone-ship' : entry.rewound ? cn('inset-ring inset-ring-current', text) : bar,
                        out ? 'opacity-12' : entry === shown ? 'opacity-100' : bar === 'bg-tone-quiet' && !working ? 'opacity-40 group-data-view/bar:opacity-60' : 'opacity-70 group-data-view/bar:opacity-100',
                      )}
                      style={{ height: `${Math.max(10, (weight(entry) / tallest) * 100)}%` }}
                    />
                  </span>
                  {mark && <span data-mark={mark} className={cn('absolute bottom-0', MARK[mark], out && 'opacity-20')} />}
                </div>
              )
            })}
            {to < size && <div style={{ flex: `${size - to} 1 0` }} />}
          </div>
          )
        })}
      </div>

          <div className="mt-1 flex h-4.5 gap-2.5 text-xs">
            {days.map((day) => (
              <span key={day.key} className="@container min-w-0" style={share(day.entries.length)}>
                <button
                  type="button"
                  aria-label={`Go to ${date(day.ts)}`}
                  onClick={() => onJump((day.entries.find((e) => matching?.has(e.id)) ?? day.entries[0]!).id)}
                  className={cn('hidden rounded-sm whitespace-nowrap tabular-nums outline-none hover:text-foreground hover:underline hover:underline-offset-2 focus-visible:ring-2 focus-visible:ring-ring @min-[2.1rem]:block', day.key === currentDay ? 'text-foreground' : 'text-subtle')}
                >
                  {date(day.ts)}
                </button>
              </span>
            ))}
          </div>
        </div>
      </div>

      {card && shown && <Card entry={shown} left={card.left} top={card.top} compact={card.compact} />}
    </div>
  )
})

function Card({ entry, left, top, compact }: { entry: EntrySummary; left: number; top: number; compact: boolean }) {
  const { title } = requestTitle(entry)
  const took = entry.endTs - entry.ts
  const working = entry.status === 'working'
  return (
    <div
      aria-hidden
      data-strip-card
      style={{ left, top, width: CARD_WIDTH }}
      className="pointer-events-none fixed z-30 max-w-[calc(100vw-2.5rem)] origin-top rounded-lg border bg-popover px-3 py-2.5 text-popover-foreground shadow-lg transition-[opacity,scale] duration-125 ease-out starting:scale-98 starting:opacity-0"
    >
      <p className="flex justify-between gap-3 text-xs text-subtle tabular-nums">
        <span>#{entry.seq}<span className="ml-2.5">{date(entry.ts)}, {time(entry.ts)}</span></span>
        {!compact && took > 5_000 && !working && <span>Took {duration(took)}</span>}
      </p>
      <p className={cn('mt-1 text-sm leading-5 font-medium wrap-break-word', compact ? 'truncate' : 'line-clamp-2', entry.kind === 'shell' && 'font-mono font-normal')}>{title || 'Sent an image'}</p>
      {!compact && (
        <>
          {entry.summary && <p className={cn('mt-1 line-clamp-2 text-sm leading-5 wrap-break-word text-muted-foreground', entry.status === 'failed' && 'text-destructive')}>{entry.summary}</p>}
          <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-subtle">
            {!(working && entry.label === 'discussion') && <span className={cn('font-medium', LABEL_META[entry.label].text)}>{LABEL_META[entry.label].name}</span>}
            {working && <span className="text-tone-ship">Working now</span>}
            {entry.fileCount > 0 && <span>{count(entry.fileCount, 'file')}</span>}
            <Counts additions={entry.additions} deletions={entry.deletions} />
            {entry.status === 'interrupted' && <span className="inline-flex items-center gap-1.5 text-foreground"><span className={MARK.stopped} />Stopped early</span>}
            {entry.status === 'failed' && <span className="inline-flex items-center gap-1.5 text-destructive"><span className={MARK.trouble} />Failed</span>}
            {entry.unresolvedErrorCount > 0 && <span className="inline-flex items-center gap-1.5 text-destructive"><span className={MARK.trouble} />{count(entry.unresolvedErrorCount, 'unresolved error')}</span>}
            {entry.rewound && <span>Rewound later</span>}
          </p>
        </>
      )}
    </div>
  )
}
