/** The same list with one item put right before or after another. */
export function moveTo(ids: string[], id: string, target: string, after: boolean): string[] {
  if (id === target || !ids.includes(id)) return ids
  const rest = ids.filter((one) => one !== id)
  const at = rest.indexOf(target)
  if (at < 0) return ids
  rest.splice(at + (after ? 1 : 0), 0, id)
  return rest
}

export const isLatestFirst = (list: { updatedAt: number }[]) => list.every((one, i) => i === 0 || list[i - 1]!.updatedAt >= one.updatedAt)

/** The full order after the shown items were moved: hidden ones keep their places, shown ones fill theirs in the new order. */
export function keepHidden(all: string[], moved: string[]): string[] {
  if (!moved.length) return moved
  const shown = new Set(moved)
  const queue = [...moved]
  return all.map((id) => (shown.has(id) ? queue.shift()! : id))
}
