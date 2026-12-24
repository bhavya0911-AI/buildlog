import { useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { rowMemory, useRows, type RowMemory } from '@/hooks/use-rows'

export interface RowGroup<T> {
  key: string
  /** Named above its rows, when there is a name. */
  label?: string
  rows: T[]
}

interface VirtualRowsProps<T> {
  scroller: RefObject<HTMLElement | null>
  /** Has to stay the same between renders for as long as the rows do. */
  groups: RowGroup<T>[]
  guess: number
  row: (row: T) => ReactNode
  /** Keeps the place for the next time the list is opened. */
  memory?: RowMemory
  /** What the list is sorted and filtered by. When you change that, it starts from the top again. */
  order?: string
}

/** Moves the hold to the next row when the one in view went somewhere else, so the view does not go with it. */
function holdStill(kept: RowMemory, before: RowGroup<{ id: string }>[], after: RowGroup<{ id: string }>[]): void {
  if (!kept.anchor) return
  const rows = before.flatMap((g) => g.rows.map((r) => r.id))
  const at = rows.indexOf(kept.anchor.id)
  const [held, next, third] = [rows[at], rows[at + 1], rows[at + 2]]
  if (held === undefined || next === undefined || third === undefined) return
  const place = new Map(after.flatMap((g) => g.rows).map((r, i) => [r.id, i]))
  const [a, b, c] = [place.get(held), place.get(next), place.get(third)]
  if (b === undefined || (a !== undefined && b === a + 1) || c !== b + 1) return
  const heading = before.some((g) => g.label && g.rows[0]?.id === next) ? kept.heading : 0
  kept.anchor = { id: next, offset: kept.anchor.offset + (kept.heights.get(held) ?? 0) + heading }
}

/** A plain list that only keeps the rows near the view on the page, so its size does not grow with the history. */
export function VirtualRows<T extends { id: string }>({ scroller, groups, guess, row, memory, order }: VirtualRowsProps<T>) {
  const list = useRef<HTMLDivElement>(null)
  const [own] = useState(() => memory ?? rowMemory())
  if (!groups.some((g) => g.label)) own.heading = 0
  const ids = useMemo(() => groups.map((g) => ({ key: g.key, ids: g.rows.map((r) => r.id) })), [groups])
  // Before useRows puts the held row back in its place.
  const last = useRef(groups)
  useLayoutEffect(() => {
    if (last.current !== groups) holdStill(own, last.current, groups)
    last.current = groups
  }, [groups, own])
  const { pieces } = useRows({ scroller, list, groups: ids, guess, memory: own, order })
  return (
    <div ref={list}>
      {pieces.map((piece) => {
        if ('gap' in piece) return <div key={piece.key} aria-hidden style={{ height: piece.gap }} />
        const group = groups[piece.group]!
        return (
          <section key={group.key} aria-label={group.label}>
            {group.label && <h2 data-heading className="pt-6 pb-1.5 text-sm font-medium text-muted-foreground">{group.label}</h2>}
            <ul>
              {piece.parts.map((part, at) => 'gap' in part
                ? <li key={`gap:${at}`} aria-hidden style={{ height: part.gap }} />
                : <li key={group.rows[part.row]!.id} data-placed={group.rows[part.row]!.id} className="-mx-3">{row(group.rows[part.row]!)}</li>)}
            </ul>
          </section>
        )
      })}
    </div>
  )
}
