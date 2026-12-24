import { getSchema } from '@tiptap/core'
import { EditorState, TextSelection, type Command } from '@tiptap/pm/state'
import { describe, expect, it } from 'vitest'
import { doneItems, highlighted, indentItem, moveBlock, moveTo, planExtensions, restoreDone, setDone, tickItem, tidy } from '../src/renderer/src/lib/plan-editor'
import { addTaskToDoc, EMPTY_PLAN, itemDetails, matchingTask, mergePlanDocs, planPicks, planRequest, planTasks, plainText, restoreDoneInDoc, toggleTaskInDoc, updateTaskInDoc, type PlanDoc, type PlanNode } from '../src/shared/plan'
import { redact } from '../src/shared/redact'
import { reopen, store, useHome } from './home'

const schema = getSchema(planExtensions())
const p = (text = '', ...marks: { type: string }[]): PlanNode => ({ type: 'paragraph', ...(text && { content: [{ type: 'text', text, ...(marks.length && { marks }) }] }) })
const h = (text: string): PlanNode => ({ type: 'heading', attrs: { level: 1 }, content: p(text).content })
const item = (text: string, ...more: PlanNode[]): PlanNode => ({ type: 'taskItem', attrs: { checked: false }, content: [p(text), ...more] })
const ticked = (text: string): PlanNode => ({ ...item(text), attrs: { checked: true } })
const point = (text: string, ...more: PlanNode[]): PlanNode => ({ type: 'listItem', content: [p(text), ...more] })
const tasks = (...content: PlanNode[]): PlanNode => ({ type: 'taskList', content })
const bullets = (...content: PlanNode[]): PlanNode => ({ type: 'bulletList', content })
const doc = (...content: PlanNode[]): PlanDoc => ({ type: 'doc', content })

const open = (...content: PlanNode[]) => EditorState.create({ doc: schema.nodeFromJSON(doc(...content)) })
function find(state: EditorState, text: string): number {
  let at = -1
  state.doc.descendants((node, pos) => void (node.isText && node.text!.includes(text) && (at = pos)))
  return at
}
/** Runs commands with the cursor in `text`, then tidies up as the editor does. */
function act(state: EditorState, text: string | null, ...commands: Command[]): EditorState {
  if (text) state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, find(state, text) + 1)))
  for (const command of commands) {
    command(state, (tr) => (state = state.apply(tr)))
    const fix = tidy(state, 1_000)
    if (fix) state = state.apply(fix)
    state.doc.check()
  }
  return state
}
/** The page as indented lines. */
function lines(state: EditorState): string[] {
  const walk = (nodes: PlanNode[] = [], depth = 0): string[] => nodes.flatMap((n) => /List$/.test(n.type)
    ? n.content!.flatMap((i) => [`${'  '.repeat(depth)}${i.type === 'taskItem' ? (i.attrs!.checked ? '[x]' : '[ ]') : '-'} ${plainText(i.content![0]!)}`, ...walk(i.content!.slice(1), depth + 1)])
    : [`${'  '.repeat(depth)}${n.type === 'heading' ? '# ' : ''}${plainText(n)}`])
  return walk(state.doc.toJSON().content)
}
const finished = (state: EditorState) => doneItems(state.doc).map((d) => plainText(d.item.content![0]!))
const cursorIn = (state: EditorState) => state.selection.$from.parent.textContent
useHome()

describe('finishing items', () => {
  const start = () => open(tasks(item('One'), item('Two', p('Why it matters'))), h('Later'), tasks(item('Three', tasks(item('Part')))))

  it('moves a ticked item to Done with its details, date and heading, and puts it back there', () => {
    let state = act(act(start(), 'Two', tickItem), 'Three', tickItem)
    expect(lines(state)).toEqual(['[ ] One', '# Later'])
    expect(finished(state)).toEqual(['Three', 'Two'])
    const [three, two] = doneItems(state.doc)
    expect([three!.under, two!.under, two!.at, itemDetails(two!.item)]).toEqual(['Later', null, 1_000, 'Why it matters'])
    state = act(state, null, restoreDone(three!.id))
    expect(lines(state)).toEqual(['[ ] One', '# Later', '[ ] Three', '  [ ] Part'])
    // A deleted entry comes back where it was.
    state = act(act(state, 'One', tickItem), null, setDone((now) => now.slice(1)))
    expect(finished(state)).toEqual(['Two'])
    expect(finished(act(state, null, setDone((now) => now.toSpliced(0, 0, three!))))).toEqual(['Three', 'Two'])
  })

  it('keeps an item in place when it sits inside another or has nothing in it', () => {
    const state = act(start(), 'Part', tickItem)
    expect(lines(state)).toContain('  [x] Part')
    expect(finished(state)).toEqual([])
    expect(tidy(open(tasks(ticked('')), p()))).toBeNull()
  })

  it('puts it at the end of the page when its heading is gone', () => {
    let state = act(open(h('Old'), tasks(item('One')), p()), 'One', tickItem)
    state = state.apply(state.tr.delete(0, state.doc.firstChild!.nodeSize).insertText('Notes', 1))
    expect(lines(act(state, null, restoreDone(doneItems(state.doc)[0]!.id)))).toEqual(['Notes', '[ ] One'])
  })
})

describe('arranging items', () => {
  const [up, down] = [moveBlock(-1), moveBlock(1)]

  it('moves an item within a list, over a heading and back, and stops at both ends', () => {
    const state = open(tasks(item('One', p('Detail')), item('Two')), h('Later'), tasks(item('Three')), p())
    expect(lines(act(state, 'One', up))).toEqual(lines(state))
    expect(lines(act(state, 'One', down))).toEqual(['[ ] Two', '[ ] One', '  Detail', '# Later', '[ ] Three', ''])
    const moved = act(state, 'One', down, down)
    expect(lines(moved)).toEqual(['[ ] Two', '# Later', '[ ] One', '  Detail', '[ ] Three', ''])
    expect(cursorIn(moved)).toBe('One')
    expect(lines(act(moved, null, up, up, up))).toEqual(lines(state))
  })

  it('steps through a list of another kind one item at a time', () => {
    const state = act(open(bullets(point('A'), point('B')), tasks(item('Task')), p('End'), p()), 'Task', up)
    expect(lines(state)).toEqual(['- A', '[ ] Task', '- B', 'End', ''])
    const top = act(state, null, up)
    expect([lines(top), cursorIn(top)]).toEqual([['[ ] Task', '- A', '- B', 'End', ''], 'Task'])
    const bottom = act(top, null, down, down, down)
    expect([lines(bottom), bottom.doc.childCount]).toEqual([['- A', '- B', 'End', '[ ] Task', ''], 4])
  })

  it('drops any piece into any gap without losing or repeating anything', () => {
    const start = open(p('Top'), tasks(item('One', tasks(item('Sub'), item('Sub two'))), item('Two', p('Detail'))), h('Later'), bullets(point('Note'), point('Other')), p())
    const pieces: number[] = []
    const gaps = new Set<number>()
    start.doc.descendants((node, pos, parent) => {
      if (!/Item$/.test(node.type.name) && (parent !== start.doc || /List$/.test(node.type.name))) return
      if (node.textContent) pieces.push(pos)
      gaps.add(pos).add(pos + (node.textContent ? node.nodeSize : 0))
    })
    const words = (state: EditorState) => lines(state).map((l) => l.replace(/^[\s#\-[\]x]+/, '')).filter(Boolean).sort()
    for (const from of pieces) for (const gap of gaps) {
      const node = start.doc.nodeAt(from)!
      if (gap > from && gap < from + node.nodeSize) continue
      const next = act(start, null, moveTo(from, gap))
      expect(words(next)).toEqual(words(start))
      expect(cursorIn(next)).toBe((node.isTextblock ? node : node.firstChild!).textContent)
      if (gap === from || gap === from + node.nodeSize) expect(lines(next)).toEqual(lines(start))
    }
  })

  it('indents a bullet under the checkbox above it, and joins lists that end up next to each other', () => {
    const state = act(open(tasks(item('One')), bullets(point('Note'), point('Other')), p()), 'Note', indentItem)
    expect([lines(state), cursorIn(state)]).toEqual([['[ ] One', '  - Note', '- Other', ''], 'Note'])
    expect(act(open(tasks(item('One')), tasks(item('Two')), p()), 'One', setDone((d) => d)).doc.childCount).toBe(2)
  })
})

describe('copying for Claude', () => {
  const plan = doc(
    tasks(item('Add a date filter'), item('Fix the empty state', p('Text wraps badly.'), tasks(item('Small windows', bullets(point('Under 400px'))), ticked('Large windows')))),
    h('Ideas'), bullets(point('Weekly summary')), p('Keep it simple.'), tasks(item('')), p(),
  )
  const request = (...ids: string[]) => planRequest('Potluck', plan, new Set(ids))
  const everything = planPicks(plan)

  it('lists everything still to do at every depth', () => {
    expect(everything.map((x) => [x.id, x.depth, x.heading, x.title])).toEqual([
      ['0.0', 0, null, 'Add a date filter'], ['0.1', 0, null, 'Fix the empty state'], ['0.1.2.0', 1, null, 'Small windows'], ['0.1.2.0.1.0', 2, null, 'Under 400px'], ['2.0', 0, 'Ideas', 'Weekly summary'], ['3', 0, 'Ideas', 'Keep it simple.'],
    ])
  })

  const cases: [name: string, ids: string[], text: string][] = [
    ['everything, numbered, with details and headings', everything.map((x) => x.id), 'Please make these changes in Potluck.\n\n1. Add a date filter\n2. Fix the empty state\n   Text wraps badly.\n   - [ ] Small windows\n     - Under 400px\n\n## Ideas\n\n3. Weekly summary\n\nKeep it simple.\n'],
    ['an item without the parts that were left out', ['0.1'], 'Please make this change in Potluck.\n\nFix the empty state\nText wraps badly.\n'],
    ['a part, naming the item it belongs to', ['0.1.2.0'], 'Please make this change in Potluck.\n\n### Fix the empty state\n\nSmall windows\n'],
    ['a deeper part, naming both', ['0.0', '0.1.2.0.1.0'], 'Please make these changes in Potluck.\n\n1. Add a date filter\n\n### Fix the empty state, Small windows\n\n2. Under 400px\n'],
    ['a part whose parent was left out in between', ['0.1', '0.1.2.0.1.0'], 'Please make this change in Potluck.\n\nFix the empty state\nText wraps badly.\n- Small windows\n  - Under 400px\n'],
    ['plain writing on its own', ['3'], 'Here are my notes on Potluck.\n\nKeep it simple.\n'],
  ]
  for (const [name, ids, text] of cases) it(`copies ${name}`, () => expect(request(...ids)).toBe(text))

  it('leaves out keys that were typed into the plan', () => {
    const secret = doc(tasks(item('Use sk-ant-api03-abcdefghijklmnopqrstuvwx for this')))
    expect(redact(planRequest('Potluck', secret, new Set(['0.0'])))).not.toContain('abcdefghijklmnop')
  })

  it('takes only the lines that are highlighted', () => {
    const state = open(...plan.content!)
    const pick = (from: string, a: number, to: string, b: number) => highlighted(state.apply(state.tr.setSelection(TextSelection.create(state.doc, find(state, from) + a, find(state, to) + b))), everything)
    expect(pick('Small windows', 2, 'Small windows', 5)).toEqual(['0.1.2.0'])
    expect(pick('Text wraps badly.', 0, 'Text wraps badly.', 4)).toEqual(['0.1'])
    expect(pick('Add a date filter', 4, 'Small windows', 3)).toEqual(['0.0', '0.1', '0.1.2.0'])
    expect(pick('Weekly summary', 0, 'Keep it simple.', 4)).toEqual(['2.0', '3'])
    // Ending right before the first letter of a line does not count, and neither do a cursor or a heading.
    expect(pick('Add a date filter', 0, 'Fix the empty state', 0)).toEqual(['0.0'])
    expect(pick('Small windows', 2, 'Small windows', 2)).toEqual([])
    expect(pick('Ideas', 0, 'Ideas', 5)).toEqual([])
  })
})

describe('saved plans', () => {
  const titles = (d: PlanDoc) => planTasks(d).map((t) => t.title)

  it('keeps one per project, and never saves over a newer one', () => {
    expect(store.plan('/a')).toBeNull()
    store.savePlan('/a', doc(p('Newer')), null)
    for (const expected of [null, doc(p('Older'))]) expect(() => store.savePlan('/a', EMPTY_PLAN, expected)).toThrow()
    expect(plainText(store.plan('/a')!)).toBe('Newer')
    store.savePlan('/a', { ...doc(p('Second')), attrs: { done: [{ id: 'x', at: 1, under: null, item: item('Old') }] } })
    store.savePlan('/b', doc(p('Other')))
    reopen()
    expect([plainText(store.plan('/a')!), store.plan('/a')!.attrs!.done!.length, plainText(store.plan('/b')!)]).toEqual(['Second', 1, 'Other'])
  })

  it('moves a draft into a real folder, after the tasks that are already there', () => {
    expect(store.settings().startPage).toBe('plans')
    const draft = store.createDraftPlan('draft:1', 'Invoice App', addTaskToDoc(EMPTY_PLAN, 'Draft task'))
    expect(draft).toMatchObject({ projectId: 'draft:1', projectName: 'Invoice App', mapped: false })
    expect(store.plans()).toHaveLength(1)
    store.savePlan('/work/existing', addTaskToDoc(EMPTY_PLAN, 'Existing task'))
    const mapped = store.mapPlanProject('draft:1', '/work/existing')
    expect(mapped).toMatchObject({ mapped: true, projectId: '/work/existing' })
    expect(titles(mapped.doc)).toEqual(['Existing task', 'Draft task'])
    expect(store.plan('draft:1')).toBeNull()
    expect(mergePlanDocs(null, draft.doc)).toEqual(draft.doc)
  })

  it('edits, finishes and restores single tasks, also after others have moved', () => {
    let d = doc(tasks(item('Task A'), item('Task B', p('Important', { type: 'bold' }), tasks(item('Subtask B1'))), item('Task C')))
    const b = planTasks(d).find((t) => t.title === 'Task B')!
    expect(b.details).toBe('**Important**')
    // Task A finishes while Task B is being edited at its old position.
    d = addTaskToDoc(toggleTaskInDoc(d, '0.0', 2000, 'done-a'), 'Task D', 'Export via WebKit')
    d = updateTaskInDoc(d, b.id, 'Task B edited', b.details, b.title)
    const left = ['Task B edited', 'Subtask B1', 'Task C', 'Task D']
    expect(titles(d)).toEqual(left)
    expect(planTasks(d)[0]!.details).toBe('**Important**')
    expect(planTasks(d).at(-1)).toMatchObject({ details: 'Export via WebKit', checked: false })
    expect(d.attrs?.done).toHaveLength(1)
    d = restoreDoneInDoc(d, 'done-a')
    expect(titles(d)).toEqual([...left, 'Task A'])
    expect(d.attrs?.done).toEqual([])
  })

  it('puts the only task of a list back under its heading, or at the end without one', () => {
    let d = updateTaskInDoc(doc(h('Later'), tasks(item('Only'))), '1.0', 'Only one', 'Why\n\nHow')
    expect(planTasks(d)).toMatchObject([{ title: 'Only one', details: 'Why\n\nHow' }])
    d = restoreDoneInDoc(toggleTaskInDoc(d, '1.0', 1, 'done'), 'done')
    expect(planPicks(d)).toMatchObject([{ heading: 'Later', title: 'Only one' }])
    expect(planTasks(restoreDoneInDoc(toggleTaskInDoc(doc(tasks(item('Alone'))), '0.0', 1, 'done'), 'done'))).toMatchObject([{ title: 'Alone' }])
  })

  it('refuses to guess which task was meant', () => {
    const list = (...names: string[]) => planTasks(doc(tasks(...names.map((name) => item(name)))))
    const original = list('A', 'B', 'C')[1]!
    expect([list('B', 'C'), list('B', 'B'), list('A', 'C')].map((now) => matchingTask(now, original)?.id)).toEqual(['0.0', undefined, undefined])
  })
})
