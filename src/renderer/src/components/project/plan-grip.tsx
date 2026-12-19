import { useEffect, useRef, useState, type DragEvent as ReactDragEvent, type RefObject } from 'react'
import type { Editor } from '@tiptap/react'
import { GripVerticalIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { itemDepth, moveTo } from '@/lib/plan-editor'

interface Block {
  pos: number
  dom: HTMLElement
}

/** The item or block at a point. Over an indented item, pointing further left picks the one it belongs to. */
function blockAt({ view }: Editor, x: number, y: number): Block | null {
  const box = view.dom.getBoundingClientRect()
  const found = view.posAtCoords({ left: Math.min(Math.max(x, box.left + 4), box.right - 4), top: Math.min(Math.max(y, box.top + 4), box.bottom - 4) })
  if (!found) return null
  const $pos = view.state.doc.resolve(Math.max(found.pos, found.inside))
  for (let depth = itemDepth($pos) || Math.min($pos.depth, 1); depth > 0; depth -= 2) {
    const pos = $pos.before(depth)
    const dom = view.nodeDOM(pos)
    if (dom instanceof HTMLElement && (depth <= 2 || x >= dom.getBoundingClientRect().left - 24)) return { pos, dom }
  }
  return null
}

/** A handle that follows the pointer from item to item. Keyboard users have Alt with the arrow keys. */
export function PlanGrip({ editor, page }: { editor: Editor; page: RefObject<HTMLDivElement | null> }) {
  const [spot, setSpot] = useState<{ pos: number; top: number; left: number } | null>(null)
  const [line, setLine] = useState<{ top: number; left: number } | null>(null)
  const moving = useRef<number | null>(null)
  const gap = useRef<number | null>(null)

  // A drop redraws the page, which can remove the handle before it hears that the drag is over. So both ends call this.
  const end = () => {
    moving.current = gap.current = null
    setLine(null)
    setSpot(null)
  }

  useEffect(() => {
    const area = page.current
    if (!area) return
    const hide = () => setSpot(null)
    const locate = (event: MouseEvent) => {
      // On the handle itself, stay with the item it belongs to.
      if (event.buttons || (event.target as HTMLElement).closest('[draggable=true]')) return
      const block = blockAt(editor, event.clientX, event.clientY)
      const node = block && editor.state.doc.nodeAt(block.pos)
      if (!block || !node?.textContent.trim()) return hide()
      const text = editor.view.coordsAtPos(block.pos + (node.isTextblock ? 1 : 2))
      const from = area.getBoundingClientRect()
      setSpot({ pos: block.pos, top: (text.top + text.bottom) / 2 - from.top - 12, left: block.dom.getBoundingClientRect().left - from.left - 22 })
    }
    // The editor has its own idea of dropping, made for text. While an item is being dragged, these come first.
    const over = (event: DragEvent) => {
      if (moving.current === null) return
      event.preventDefault()
      event.stopPropagation()
      const block = blockAt(editor, event.clientX, event.clientY)
      const node = block && editor.state.doc.nodeAt(block.pos)
      if (!block || !node) return
      const rect = block.dom.getBoundingClientRect()
      const from = area.getBoundingClientRect()
      // The empty line at the end stands for the end of the page, so nothing goes below it.
      const below = event.clientY > (rect.top + rect.bottom) / 2 && !(node.isTextblock && !node.content.size)
      gap.current = block.pos + (below ? node.nodeSize : 0)
      setLine({ top: (below ? rect.bottom : rect.top) - from.top - 1, left: rect.left - from.left })
    }
    const drop = (event: DragEvent) => {
      if (moving.current === null) return
      event.preventDefault()
      event.stopPropagation()
      const [from, to] = [moving.current, gap.current]
      end()
      if (to !== null) moveTo(from, to)(editor.state, editor.view.dispatch)
      editor.view.focus()
    }
    area.addEventListener('mousemove', locate)
    area.addEventListener('mouseleave', hide)
    area.addEventListener('dragover', over, true)
    area.addEventListener('drop', drop, true)
    editor.on('update', hide)
    return () => {
      area.removeEventListener('mousemove', locate)
      area.removeEventListener('mouseleave', hide)
      area.removeEventListener('dragover', over, true)
      area.removeEventListener('drop', drop, true)
      editor.off('update', hide)
    }
  }, [editor, page])

  const start = (event: ReactDragEvent) => {
    if (!spot) return
    moving.current = spot.pos
    const dom = editor.view.nodeDOM(spot.pos)
    event.dataTransfer.setData('text/plain', editor.state.doc.nodeAt(spot.pos)?.textContent ?? '')
    event.dataTransfer.effectAllowed = 'move'
    if (dom instanceof HTMLElement) event.dataTransfer.setDragImage(dom, 0, 12)
  }
  return (
    <>
      {line && <div aria-hidden className="pointer-events-none absolute right-0 h-0.5 rounded-full bg-primary" style={line} />}
      {spot && (
        <Button
          variant="ghost"
          size="icon-xs"
          tabIndex={-1}
          draggable
          aria-label="Drag to move"
          title="Drag to move"
          className="absolute w-5 cursor-grab text-subtle active:cursor-grabbing"
          style={{ top: spot.top, left: spot.left }}
          onDragStart={start}
          onDragEnd={end}
        >
          <GripVerticalIcon />
        </Button>
      )}
    </>
  )
}
