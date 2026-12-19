import { useEffect, useRef, type DragEvent as ReactDragEvent } from 'react'
import { flushSync } from 'react-dom'
import { moveTo } from '@/lib/reorder'

const TYPE = 'application/x-buildlog-row'
const SLIDE = 'transform 200ms cubic-bezier(0.23, 1, 0.32, 1)'

/**
 * Takes a row out of its list and holds a space open for it. Rows only ever slide down, to make room. A row that
 * has to go up does so at once, because two directions at the same time are hard to follow. While the list has
 * `data-dragging`, its projects are folded.
 */
function lift(list: HTMLElement, source: HTMLElement) {
  const others = () => [...list.children].filter((el): el is HTMLElement => el instanceof HTMLElement && el !== source)
  const rows = () => others().filter((el) => el.dataset.row !== undefined)
  const home = () => rows().filter((el) => source.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_PRECEDING).length

  const { height } = list.getBoundingClientRect()
  const { top } = source.getBoundingClientRect()
  list.dataset.dragging = ''
  const room = source.offsetHeight + (parseFloat(getComputedStyle(list).rowGap) || 0)
  // Folding pulls the rows up. This keeps the picked-up row's place under the pointer, and the page as tall as it was.
  list.style.paddingTop = `${parseFloat(getComputedStyle(list).paddingTop) + top - source.getBoundingClientRect().top}px`
  list.style.height = `${height}px`
  Object.assign(source.style, { position: 'absolute', visibility: 'hidden' })

  let spot = home()
  const open = (at: number, slide = true) => {
    spot = at
    const below = rows()[at]
    let down = false
    for (const el of others()) {
      // What comes after the last row, such as "Show more", is always below the space.
      down ||= el === below || el.dataset.row === undefined
      const moved = !!el.style.transform
      if (down === moved) continue
      el.style.transition = down && slide ? SLIDE : 'none'
      el.style.transform = down ? `translateY(${room}px)` : ''
    }
  }
  open(spot, false)

  return {
    /** Opens the space where the pointer is. */
    over: (clientY: number) => {
      const y = clientY - list.getBoundingClientRect().top
      open(rows().filter((el, i) => y > el.offsetTop + el.offsetHeight / 2 + (i >= spot ? room : 0)).length)
    },
    back: () => open(home()),
    spot: () => {
      const all = rows()
      return all[spot] ? { target: all[spot].dataset.row!, after: false } : all.length ? { target: all.at(-1)!.dataset.row!, after: true } : null
    },
    end: () => {
      delete list.dataset.dragging
      for (const el of [list, ...(list.children as Iterable<Element>)]) {
        if (!(el instanceof HTMLElement)) continue
        for (const name of ['padding-top', 'height', 'position', 'visibility', 'transition', 'transform']) el.style.removeProperty(name)
      }
    },
  }
}

/** Colours the row for a moment, so it is easy to find again once the projects unfold. */
function markLanded(row: HTMLElement) {
  const button = row.querySelector('button')
  button?.scrollIntoView({ block: 'nearest' })
  button?.animate([{ backgroundColor: 'oklch(from var(--primary) l c h / 18%)', offset: 0 }], { duration: 900, easing: 'ease' })
}

/** Dragging the rows of one list up and down. Rows carry `data-row` with their id. The menu on each row does the same by keyboard. */
export function useReorder(ids: string[], onArrange: (ids: string[]) => void) {
  const list = useRef<HTMLUListElement>(null)
  const now = useRef({ ids, onArrange })
  const stop = useRef<(() => void) | null>(null)
  useEffect(() => {
    now.current = { ids, onArrange }
  })
  useEffect(() => () => stop.current?.(), [])

  const place = (id: string, target: string, after: boolean) => {
    const next = moveTo(now.current.ids, id, target, after)
    const changed = next.some((one, i) => one !== now.current.ids[i])
    if (changed) now.current.onArrange(next)
    return changed
  }

  const start = (id: string) => (event: ReactDragEvent) => {
    // A session row sits inside its project, which can be dragged too.
    event.stopPropagation()
    stop.current?.()
    const box = list.current
    const source = [...(box?.children ?? [])].find((el): el is HTMLElement => el instanceof HTMLElement && el.dataset.row === id)
    if (!box || !source) return
    event.dataTransfer.setData(TYPE, id)
    event.dataTransfer.effectAllowed = 'move'
    let lifted: ReturnType<typeof lift> | null = null
    let inside = false
    // The browser gives up on a drag when its row changes before the drag has begun.
    const timer = setTimeout(() => (lifted = lift(box, source)))

    // These come before anything else on the page, so a row can never be dropped into a plan as text.
    const over = (e: DragEvent) => {
      e.stopPropagation()
      const side = box.closest('[data-slot=sidebar-content]')?.getBoundingClientRect()
      inside = !!side && e.clientX >= side.left && e.clientX <= side.right
      if (!inside) return lifted?.back()
      e.preventDefault()
      lifted?.over(e.clientY)
    }
    const drop = (e: DragEvent) => {
      e.preventDefault()
      e.stopPropagation()
      const to = inside ? lifted?.spot() : null
      stop.current?.()
      if (to && flushSync(() => place(id, to.target, to.after))) markLanded(source)
    }
    const end = () => stop.current?.()
    // Letting go just as the pointer reaches another element only counts when that element was accepted on entry.
    window.addEventListener('dragenter', over, true)
    window.addEventListener('dragover', over, true)
    window.addEventListener('drop', drop, true)
    window.addEventListener('dragend', end, true)
    stop.current = () => {
      clearTimeout(timer)
      window.removeEventListener('dragenter', over, true)
      window.removeEventListener('dragover', over, true)
      window.removeEventListener('drop', drop, true)
      window.removeEventListener('dragend', end, true)
      stop.current = null
      lifted?.end()
    }
  }
  return { list, start, place }
}
