import type { Editor } from '@tiptap/core'
import { fadeOut, glide } from '@/lib/glide'
import { heldAt, holdTick, releaseTick, settleTicks } from '@/lib/plan-editor'

const HOLD = 450
const FADE = 120
const fading = new WeakMap<Element, Animation>()

const rowAt = (editor: Editor, pos: number | undefined): Element | null => {
  const dom = pos === undefined ? null : editor.view.nodeDOM(pos)
  return dom instanceof Element ? dom : null
}

/**
 * Everything that moves up when an item leaves: the lines of the page, and the Done list under it. The editor
 * draws all lines again when an item moves to Done, so each one is known by its node in the document.
 */
function pageRows(editor: Editor): [unknown, Element][] {
  const rows: [unknown, Element][] = []
  if (editor.isDestroyed) return rows
  const add = (node: unknown, pos: number) => {
    const row = rowAt(editor, pos)
    if (row) rows.push([node, row])
  }
  editor.state.doc.forEach((block, offset) => {
    if (/List$/.test(block.type.name)) block.forEach((item, at) => add(item, offset + 1 + at))
    else add(block, offset)
  })
  const done = editor.view.dom.closest('[data-plan-page]')?.querySelector('[data-plan-done]')
  if (done) rows.push(['done', done])
  return rows
}

/** Shows the tick for a moment, fades the item out, then closes the gap it leaves. */
export function finishItem(editor: Editor, pos: number): void {
  const id = holdTick(editor, pos)
  const row = () => (editor.isDestroyed ? null : rowAt(editor, heldAt(editor.state, id)))
  setTimeout(() => {
    const leaving = row()
    if (leaving) fading.set(leaving, fadeOut(leaving, FADE))
  }, HOLD - FADE)
  setTimeout(() => {
    const leaving = row()
    if (!leaving) return
    glide(() => pageRows(editor), () => settleTicks(editor, id))
    // It stays on the page when its words were deleted in the meantime.
    if (leaving.isConnected) fading.get(leaving)?.cancel()
  }, HOLD)
}

/** Unticks an item that has not left yet. */
export function keepItem(editor: Editor, pos: number): void {
  releaseTick(editor, pos)
  const row = rowAt(editor, pos)
  if (row) fading.get(row)?.cancel()
}
