import { Extension, InputRule, textblockTypeInputRule, type Editor, type Extensions } from '@tiptap/core'
import { Document } from '@tiptap/extension-document'
import { Heading } from '@tiptap/extension-heading'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import { Placeholder } from '@tiptap/extensions'
import { Fragment, type Node as ProseNode, type ResolvedPos } from '@tiptap/pm/model'
import { liftListItem, sinkListItem } from '@tiptap/pm/schema-list'
import { Plugin, PluginKey, TextSelection, type Command, type EditorState, type Transaction } from '@tiptap/pm/state'
import { canJoin } from '@tiptap/pm/transform'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { StarterKit } from '@tiptap/starter-kit'
import type { DoneItem, PlanNode, PlanPick } from '@shared/plan'

export type BlockKind = 'task' | 'bullet' | 'heading' | 'text'
type Dispatch = ((tr: Transaction) => void) | undefined

const isList = (node: ProseNode | null | undefined) => !!node && ['taskList', 'bulletList', 'orderedList'].includes(node.type.name)
const isItem = (node: ProseNode | null | undefined) => !!node && ['taskItem', 'listItem'].includes(node.type.name)
const nameOf = (node: ProseNode) => node.textContent.trim()

/** How deep the innermost list item around a position is. 0 when there is none. */
export function itemDepth($pos: ResolvedPos): number {
  for (let d = $pos.depth; d > 0; d--) if (isItem($pos.node(d))) return d
  return 0
}

export function blockKind(state: EditorState): BlockKind | null {
  const { $from } = state.selection
  const depth = itemDepth($from)
  if (depth) return $from.node(depth).type.name === 'taskItem' ? 'task' : $from.node(depth - 1).type.name === 'bulletList' ? 'bullet' : null
  return $from.parent.type.name === 'heading' ? 'heading' : $from.parent.type.name === 'paragraph' ? 'text' : null
}

/** The picks with highlighted text in them. A cursor on its own highlights nothing. */
export function highlighted(state: EditorState, picks: PlanPick[]): string[] {
  const { from, to, empty } = state.selection
  if (empty) return []
  const known = new Set(picks.map((p) => p.id))
  const found = new Set<string>()
  state.doc.nodesBetween(from, to, (node, pos) => {
    if (!node.isTextblock || Math.min(to, pos + 1 + node.content.size) <= Math.max(from, pos + 1)) return
    const $pos = state.doc.resolve(pos)
    const path = Array.from({ length: $pos.depth + 1 }, (_, depth) => $pos.index(depth))
    // The innermost item around the text, or the block itself when it is not in a list.
    while (path.length && !known.has(path.join('.'))) path.pop()
    if (path.length) found.add(path.join('.'))
  })
  return picks.filter((p) => found.has(p.id)).map((p) => p.id)
}

/* ------------------------------------------------------------ finished items */

export const doneItems = (doc: ProseNode): DoneItem[] => doc.attrs.done ?? []

/**
 * Keeps the page tidy after every change. A ticked item moves to the Done list, which is stored on the
 * document itself, so undo brings it back. Two lists of the same kind that end up side by side become one.
 */
export function tidy(state: EditorState, now = Date.now()): Transaction | null {
  const { tr } = state
  const finished: DoneItem[] = []
  const cuts: [number, number][] = []
  let under: string | null = null
  state.doc.forEach((block, offset) => {
    if (block.type.name === 'heading') under = nameOf(block) || null
    if (block.type.name !== 'taskList') return
    const ticked: [number, number][] = []
    block.forEach((item, at) => {
      if (!item.attrs.checked || !nameOf(item)) return
      const from = offset + 1 + at
      ticked.push([from, from + item.nodeSize])
      finished.push({ id: crypto.randomUUID(), at: now, under, item: item.toJSON() as PlanNode })
    })
    cuts.push(...(ticked.length === block.childCount ? [[offset, offset + block.nodeSize] as [number, number]] : ticked))
  })
  for (const [from, to] of cuts.reverse()) tr.delete(from, to)
  if (finished.length) tr.setDocAttribute('done', [...finished.reverse(), ...doneItems(state.doc)])

  const seams: number[] = []
  tr.doc.descendants((node, pos) => {
    if (node.isTextblock) return false
    node.forEach((child, offset, index) => {
      const before = index ? node.child(index - 1) : null
      if (isList(child) && before?.type === child.type) seams.push(pos + 1 + offset)
    })
    return true
  })
  let previous: ProseNode | null = null
  tr.doc.forEach((child, offset) => {
    if (isList(child) && previous?.type === child.type) seams.push(offset)
    previous = child
  })
  for (const at of seams.sort((a, b) => b - a)) if (canJoin(tr.doc, at)) tr.join(at)
  return tr.docChanged ? tr : null
}

/** Puts a finished item back at the end of the section it came from, or at the end of the page. */
export function restoreDone(id: string): Command {
  return (state, dispatch) => {
    const done = doneItems(state.doc)
    const entry = done.find((d) => d.id === id)
    if (!entry) return false
    const item = state.schema.nodeFromJSON({ ...entry.item, attrs: { ...entry.item.attrs, checked: false } })
    const blocks: { node: ProseNode; end: number }[] = []
    state.doc.forEach((node, offset) => blocks.push({ node, end: offset + node.nodeSize }))
    const start = entry.under === null ? -1 : blocks.findIndex((b) => b.node.type.name === 'heading' && nameOf(b.node) === entry.under)
    const missing = entry.under !== null && start === -1
    const next = missing ? -1 : blocks.findIndex((b, i) => i > start && b.node.type.name === 'heading')
    const section = blocks.slice(missing ? 0 : start + 1, next === -1 ? undefined : next)
    const list = section.findLast((b) => b.node.type.name === 'taskList')
    const { tr } = state
    if (list) tr.insert(list.end - 1, item)
    else {
      const last = section.findLast((b) => nameOf(b.node))
      tr.insert(last?.end ?? (start >= 0 ? blocks[start]!.end : 0), state.schema.nodes.taskList!.create(null, item))
    }
    tr.setDocAttribute('done', done.filter((d) => d.id !== id))
    dispatch?.(tr)
    return true
  }
}

export function setDone(change: (done: DoneItem[]) => DoneItem[]): Command {
  return (state, dispatch) => {
    dispatch?.(state.tr.setDocAttribute('done', change(doneItems(state.doc))))
    return true
  }
}

export const tickItem: Command = (state, dispatch) => {
  const { $from } = state.selection
  const depth = itemDepth($from)
  const item = $from.node(depth)
  if (!depth || item.type.name !== 'taskItem' || !nameOf(item)) return false
  dispatch?.(state.tr.setNodeAttribute($from.before(depth), 'checked', !item.attrs.checked))
  return true
}

/*
 * A tick stays visible for a moment before the item moves away. Ticks on hold live in the editor's state, where
 * they follow their item through other changes. Anything still on hold is settled before saving for the last time.
 */
type TickChange = { hold: number; id: string } | { drop: string[] }
const ticks = new PluginKey<DecorationSet>('ticks')
const onHold = (state: EditorState) => ticks.getState(state)?.find() ?? []

export const isHeld = (state: EditorState, pos: number) => onHold(state).some((d) => d.from === pos)

/** The item a tick is on hold for. */
export const heldAt = (state: EditorState, id: string) => onHold(state).find((d) => d.spec.tick === id)?.from

/** Puts a tick on hold. Settling it is up to the caller. */
export function holdTick(editor: Editor, pos: number): string {
  const id = crypto.randomUUID()
  editor.view.dispatch(editor.state.tr.setMeta(ticks, { hold: pos, id } satisfies TickChange))
  return id
}

export function releaseTick(editor: Editor, pos: number): void {
  const drop = onHold(editor.state).filter((d) => d.from === pos).map((d) => d.spec.tick as string)
  if (drop.length) editor.view.dispatch(editor.state.tr.setMeta(ticks, { drop } satisfies TickChange))
}

export function settleTicks(editor: Editor, only?: string): void {
  const held = onHold(editor.state).filter((d) => !only || d.spec.tick === only)
  if (!held.length) return
  const { tr } = editor.state
  for (const { from } of held) if (tr.doc.nodeAt(from)?.type.name === 'taskItem') tr.setNodeAttribute(from, 'checked', true)
  editor.view.dispatch(tr.setMeta(ticks, { drop: held.map((d) => d.spec.tick as string) } satisfies TickChange))
}

const tickPlugin = () => new Plugin<DecorationSet>({
  key: ticks,
  state: {
    init: () => DecorationSet.empty,
    apply: (tr, current) => {
      const set = current.map(tr.mapping, tr.doc)
      const change = tr.getMeta(ticks) as TickChange | undefined
      if (!change) return set
      if ('drop' in change) return set.remove(set.find(undefined, undefined, (spec) => change.drop.includes(spec.tick)))
      const node = tr.doc.nodeAt(change.hold)
      return node ? set.add(tr.doc, [Decoration.node(change.hold, change.hold + node.nodeSize, {}, { tick: change.id })]) : set
    },
  },
})

/* ------------------------------------------------------------ shaping blocks */

/** Changes only the items the selection touches. The rest of the list stays as it is. */
function convertItems(kind: 'task' | 'bullet' | 'text'): Command {
  return (state, dispatch) => {
    const { $from, $to } = state.selection
    const range = $from.blockRange($to, isList)
    if (!range) return false
    const { nodes } = state.schema
    const list = range.parent
    const items: ProseNode[] = []
    for (let i = range.startIndex; i < range.endIndex; i++) items.push(list.child(i))
    const slice = (from: number, to: number) => {
      const part: ProseNode[] = []
      for (let i = from; i < to; i++) part.push(list.child(i))
      return part.length ? [list.type.create(list.attrs, part)] : []
    }
    const before = slice(0, range.startIndex)
    const after = slice(range.endIndex, list.childCount)
    const middle = kind === 'text'
      ? items.flatMap((item) => item.content.content)
      : [nodes[kind === 'task' ? 'taskList' : 'bulletList']!.create(null, items.map((item) => nodes[kind === 'task' ? 'taskItem' : 'listItem']!.create(null, item.content)))]
    const at = $from.before(range.depth)
    const tr = state.tr.replaceWith(at, at + list.nodeSize, Fragment.from([...before, ...middle, ...after]))
    const split = before.length ? 2 : 0
    const shift = kind === 'text' ? split - 2 : split
    const boundaries = kind === 'text' ? 2 * (items.length - 1) : 0
    tr.setSelection(TextSelection.between(tr.doc.resolve($from.pos + shift), tr.doc.resolve($to.pos + shift - boundaries)))
    dispatch?.(tr.scrollIntoView())
    return true
  }
}

export function setBlock(editor: Editor, kind: BlockKind): void {
  // Nothing was being edited, so the button adds to the end instead of changing the first line.
  if (!editor.isFocused) editor.commands.focus('end')
  const now = blockKind(editor.state)
  const target = now === kind ? 'text' : kind
  const { $from, $to } = editor.state.selection
  const inList = !!$from.blockRange($to, isList)
  if (inList) {
    editor.commands.command(({ state, dispatch }) => convertItems(target === 'heading' ? 'text' : target)(state, dispatch))
    if (target === 'heading') editor.commands.setNode('heading', { level: 1 })
  } else if (target === 'heading') editor.commands.setNode('heading', { level: 1 })
  else {
    const chain = editor.chain().clearNodes()
    if (target === 'task') chain.toggleTaskList()
    else if (target === 'bullet') chain.toggleBulletList()
    chain.run()
  }
  editor.commands.focus()
}

/** Adds an empty item after the one at `depth`, and puts the cursor in it. */
function itemAfter(tr: Transaction, $pos: ResolvedPos, depth: number): Transaction {
  const at = tr.mapping.map($pos.after(depth))
  tr.insert(at, $pos.node(depth).type.createAndFill()!)
  return tr.setSelection(TextSelection.near(tr.doc.resolve(at + 1))).scrollIntoView()
}

/** Enter in an item's details keeps writing details. On an empty line it moves on to the next item. */
const enter: Command = (state, dispatch) => {
  const { $from, empty } = state.selection
  const depth = itemDepth($from)
  if (!empty || !depth || $from.depth !== depth + 1 || $from.parent.type.name !== 'paragraph') return false
  const item = $from.node(depth)
  const index = $from.index(depth)
  if (index === 0) {
    if (item.childCount === 1 || !$from.parent.content.size || $from.parentOffset < $from.parent.content.size) return false
    dispatch?.(itemAfter(state.tr, $from, depth))
    return true
  }
  if ($from.parent.content.size) dispatch?.(state.tr.split($from.pos).scrollIntoView())
  else dispatch?.(itemAfter(state.tr.delete($from.before(), $from.after()), $from, depth))
  return true
}

/** Starts a line of details under the item. */
const addDetails: Command = (state, dispatch) => {
  const { $from, empty } = state.selection
  const depth = itemDepth($from)
  if (!empty || !depth || $from.depth !== depth + 1 || $from.parent.type.name !== 'paragraph' || !$from.parent.content.size) return false
  dispatch?.(state.tr.split($from.pos).scrollIntoView())
  return true
}

/** Indents an item under the one above, even when that one is of another kind. */
export const indentItem: Command = (state, dispatch) => {
  const { $from } = state.selection
  const depth = itemDepth($from)
  if (!depth) return false
  const item = $from.node(depth)
  if (sinkListItem(item.type)(state, dispatch)) return true
  const list = $from.node(depth - 1)
  const start = $from.before(depth - 1)
  const above = state.doc.resolve(start).nodeBefore
  if ($from.index(depth - 1) === 0 && isList(above)) {
    const inside = start - 2
    const tr = state.tr
    if (list.childCount === 1) tr.delete(start, start + list.nodeSize)
    else tr.delete($from.before(depth), $from.after(depth))
    tr.insert(inside, list.type.create(list.attrs, item))
    tr.setSelection(TextSelection.near(tr.doc.resolve(inside + 2 + ($from.pos - $from.start(depth)))))
    dispatch?.(tr.scrollIntoView())
  }
  // Tab belongs to the list. Escape leaves the page.
  return true
}

const outdentItem: Command = (state, dispatch) => {
  const depth = itemDepth(state.selection.$from)
  if (!depth) return false
  if (depth > 2) liftListItem(state.selection.$from.node(depth).type)(state, dispatch)
  return true
}

/**
 * Moves the item or block at `from` to the gap at `gap`. An item keeps its kind: dropped between two bullets,
 * a checkbox stays a checkbox. `cursor` is where the cursor sat, counted from the start of the moved piece.
 */
export function moveTo(from: number, gap: number, cursor = 1): Command {
  return (state, dispatch) => {
    const node = state.doc.nodeAt(from)
    if (!node || (gap > from && gap < from + node.nodeSize)) return false
    const $gap = state.doc.resolve(gap)
    const own = state.doc.resolve(from).parent
    const { tr } = state
    const fits = isItem(node) && $gap.parent.contentMatchAt($gap.index()).matchType(node.type)
    const wrapped = isItem(node) && !fits
    let at = gap
    if (!fits && isList($gap.parent)) {
      const index = $gap.index()
      if (index === 0) at = $gap.before()
      else if (index === $gap.parent.childCount) at = $gap.after()
      else {
        tr.split(gap)
        at = gap + 1
      }
    }
    const before = tr.steps.length
    tr.insert(at, wrapped ? own.type.create(own.attrs, node) : node)
    const inserted = tr.steps.length
    const $old = tr.doc.resolve(tr.mapping.map(from, 1))
    const alone = isList($old.parent) && $old.parent.childCount === 1
    if (alone) tr.delete($old.before(), $old.after())
    else tr.delete($old.pos, $old.pos + node.nodeSize)
    const landed = tr.mapping.slice(inserted).map(tr.mapping.slice(before, inserted).map(at, -1), -1)
    tr.setSelection(TextSelection.near(tr.doc.resolve(landed + (wrapped ? 1 : 0) + cursor)))
    dispatch?.(tr.scrollIntoView())
    return true
  }
}

/** Moves the item, or the paragraph or heading outside a list, one step up or down. */
export function moveBlock(direction: -1 | 1): Command {
  return (state, dispatch) => {
    const { $from } = state.selection
    const depth = itemDepth($from) || 1
    const at = depth === 2 && !$from.node(1).maybeChild($from.index(1) + direction) ? 1 : depth
    const next = $from.node(at - 1).maybeChild($from.index(at - 1) + direction)
    // The empty line kept at the end of the page is not something to move past.
    if (!next || (direction === 1 && at === 1 && next.isTextblock && !nameOf(next))) return true
    const edge = direction === 1 ? $from.after(at) : $from.before(at)
    const near = direction === 1 ? next.firstChild! : next.lastChild!
    const step = at === 1 && isList(next) ? near.nodeSize + 1 : next.nodeSize
    return moveTo($from.before(depth), edge + direction * step, $from.pos - $from.before(depth))(state, dispatch)
  }
}

/* ---------------------------------------------------------------- extensions */

const run = (editor: Editor, command: Command) => command(editor.state, editor.view.dispatch as Dispatch, editor.view)

/** "[] " makes a checkbox and "- " a bullet. Typed inside another list, they change that item. */
const listRule = (find: RegExp, kind: 'task' | 'bullet') =>
  new InputRule({
    find,
    handler: ({ state, range, chain }) => {
      const $at = state.doc.resolve(range.from)
      const depth = itemDepth($at)
      if (depth && ($at.depth !== depth + 1 || $at.index(depth) > 0)) return null
      const steps = chain().deleteRange(range)
      if (depth) steps.command(({ state: next, dispatch, tr }) => convertItems(kind)(next, dispatch && (() => void tr)))
      else if (kind === 'task') steps.toggleTaskList()
      else steps.toggleBulletList()
      steps.run()
      return undefined
    },
  })

const PlanKeys = Extension.create({
  name: 'planKeys',
  priority: 1000,
  addKeyboardShortcuts() {
    const key = (command: Command) => () => run(this.editor, command)
    return {
      Enter: key(enter),
      'Shift-Enter': key(addDetails),
      'Mod-Enter': key(tickItem),
      Tab: key(indentItem),
      'Shift-Tab': key(outdentItem),
      'Alt-ArrowUp': key(moveBlock(-1)),
      'Alt-ArrowDown': key(moveBlock(1)),
      Escape: () => this.editor.commands.blur(),
    }
  },
  addInputRules() {
    return [listRule(/^\s*\[[ x]?\]\s$/, 'task'), listRule(/^\s*[-+*]\s$/, 'bullet')]
  },
  addProseMirrorPlugins() {
    return [tickPlugin(), new Plugin({ appendTransaction: (transactions, _old, state) => (transactions.some((tr) => tr.docChanged) ? tidy(state) : null) })]
  },
})

const PlanDocument = Document.extend({
  addAttributes: () => ({ done: { default: [], rendered: false } }),
})

/** One level is enough for a plan. It is an h2, because the project name is the page's h1. */
const PlanHeading = Heading.extend({
  parseHTML: () => [1, 2, 3, 4, 5, 6].map((level) => ({ tag: `h${level}`, attrs: { level: 1 } })),
  renderHTML: () => ['h2', 0],
  addInputRules() {
    return [textblockTypeInputRule({ find: /^#{1,3}\s$/, type: this.type, getAttributes: { level: 1 } })]
  },
}).configure({ levels: [1] })

const PlanStarter = StarterKit.configure({ document: false, heading: false, underline: false, link: { openOnClick: false, autolink: true, defaultProtocol: 'https' }, dropcursor: { color: 'var(--primary)', width: 2 } })

export function planExtensions(taskItem: typeof TaskItem = TaskItem): Extensions {
  return [PlanStarter, PlanDocument, PlanHeading, TaskList, taskItem.extend({ addInputRules: () => [] }).configure({ nested: true }), PlanKeys, Placeholder.configure({
    includeChildren: true,
    placeholder: ({ editor, node, pos }) => {
      if (node.type.name === 'heading') return 'Heading'
      const $pos = editor.state.doc.resolve(pos)
      if (!isItem($pos.parent)) return 'Write anything, or type [] for a checkbox'
      if ($pos.index() > 0) return 'Details'
      return $pos.parent.type.name === 'taskItem' ? 'Something to change or add' : 'A point to remember'
    },
  })]
}
