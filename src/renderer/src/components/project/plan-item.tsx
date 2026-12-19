import { TaskItem } from '@tiptap/extension-list'
import { NodeViewContent, NodeViewWrapper, ReactNodeViewRenderer, useEditorState, type ReactNodeViewProps } from '@tiptap/react'
import { Checkbox } from '@/components/ui/checkbox'
import { isHeld } from '@/lib/plan-editor'
import { finishItem, keepItem } from '@/lib/plan-tick'

function PlanItem({ node, editor, getPos }: ReactNodeViewProps) {
  const held = useEditorState({ editor, selector: ({ editor: { state } }) => isHeld(state, getPos() ?? -1) })
  const checked = node.attrs.checked || held
  const name = node.firstChild?.textContent.trim() || 'Empty item'

  const change = (on: boolean) => {
    const pos = getPos()
    if (pos === undefined) return
    keepItem(editor, pos)
    // An item inside another one stays where it is. The others move to Done, after a moment to see the tick.
    if (on && editor.state.doc.resolve(pos).depth === 1) finishItem(editor, pos)
    else if (on !== node.attrs.checked) editor.view.dispatch(editor.state.tr.setNodeAttribute(pos, 'checked', on))
  }
  return (
    <NodeViewWrapper className="plan-task" data-checked={checked || undefined}>
      <span contentEditable={false} className="flex h-6 items-center" onMouseDown={(e) => e.preventDefault()}>
        <Checkbox checked={checked} disabled={!node.textContent.trim()} onCheckedChange={change} aria-label={name} />
      </span>
      <NodeViewContent className="plan-item-body" />
    </NodeViewWrapper>
  )
}

const isCheckbox = (event: Event) => !!(event.target as HTMLElement).closest?.('[data-slot=checkbox]')

export const PlanTaskItem = TaskItem.extend({
  addNodeView: () => ReactNodeViewRenderer(PlanItem, { as: 'li', stopEvent: ({ event }) => !/^(drag|drop)/.test(event.type) && isCheckbox(event) }),
})
