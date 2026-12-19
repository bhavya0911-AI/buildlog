const EASE = 'cubic-bezier(0.23, 1, 0.32, 1)'
const gliding = new WeakMap<Element, Animation>()

const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * Makes a change that moves rows, then slides each row from where it was to where it is now. Rows are matched
 * by key, because a change may draw them again. These are not CSS transitions, because the editor undoes
 * styles set on its elements.
 */
export function glide(rows: () => Iterable<[key: unknown, row: Element]>, change: () => void): void {
  if (still()) return change()
  const before = new Map([...rows()].map(([key, row]) => [key, row.getBoundingClientRect().top]))
  change()
  // The next frame, still before anything is drawn. By then the editor has filled in the rows it made again.
  requestAnimationFrame(() => {
    const now = [...rows()]
    // A row may still be on its way from the last change. Where it ends up is measured without that.
    for (const [, row] of now) gliding.get(row)?.cancel()
    const moved = now.map(([key, row]) => [row, (before.get(key) ?? NaN) - row.getBoundingClientRect().top] as const)
    for (const [row, by] of moved) {
      if (Math.abs(by) >= 1) gliding.set(row, row.animate({ transform: [`translateY(${by}px)`, 'none'] }, { duration: 200, easing: EASE }))
    }
  })
}

/** Stays faded out until it is cancelled or the row is gone. */
export const fadeOut = (row: Element, duration: number) => row.animate({ opacity: 0 }, { duration, easing: EASE, fill: 'forwards' })
