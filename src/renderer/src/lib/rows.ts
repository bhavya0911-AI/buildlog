/** The arithmetic behind long lists: which rows are on the page, and how much room stands in for the rest. */
export interface Group { key: string; ids: string[] }
export interface Layout {
  /** Top of each group, and of each row in it, from the top of the list. */
  groups: { top: number; height: number; rows: number[] }[]
  places: Map<string, { group: number; row: number }>
  total: number
}
export type Part = { gap: number } | { row: number }
export type Piece = { gap: number; key: string } | { group: number; parts: Part[] }

export function layOut(groups: Group[], heading: number, height: (id: string) => number): Layout {
  const places: Layout['places'] = new Map()
  let top = 0
  const out = groups.map((group, g) => {
    const start = top
    top += heading
    const rows = group.ids.map((id, row) => {
      places.set(id, { group: g, row })
      const at = top
      top += height(id)
      return at
    })
    return { top: start, height: top - start, rows }
  })
  return { groups: out, places, total: top }
}

export const topOf = (layout: Layout, id: string): number | null => {
  const place = layout.places.get(id)
  return place ? layout.groups[place.group]!.rows[place.row]! : null
}

/** Rows that reach into `from`..`to`, and those in `keep`, with gaps as tall as what is left out between them. */
export function pick(layout: Layout, groups: Group[], from: number, to: number, keep: ReadonlySet<string>): Piece[] {
  const pieces: Piece[] = []
  let gap = 0
  const close = () => {
    if (gap > 0) pieces.push({ gap, key: `gap:${pieces.length}` })
    gap = 0
  }
  layout.groups.forEach((group, g) => {
    const bottom = group.top + group.height
    const near = bottom > from && group.top < to
    if (!near && !(keep.size && groups[g]!.ids.some((id) => keep.has(id)))) {
      gap += group.height
      return
    }
    close()
    const parts: Part[] = []
    let left = 0
    group.rows.forEach((top, row) => {
      const end = group.rows[row + 1] ?? bottom
      if ((end > from && top < to) || keep.has(groups[g]!.ids[row]!)) {
        if (left > 0) parts.push({ gap: left })
        left = 0
        parts.push({ row })
      } else left += end - top
    })
    if (left > 0) parts.push({ gap: left })
    pieces.push({ group: g, parts })
  })
  close()
  return pieces
}
