import { rmSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { PROJECTS, Store } from '../src/main/db'
import { findGaps } from '../src/main/story/collect'
import { isLatestFirst, keepHidden, moveTo } from '../src/renderer/src/lib/reorder'
import { engine, load, project, root, store, useHome } from './home'
import { FakeTranscript } from './transcript'

const [SHOP, BLOG] = ['/work/shop', '/work/blog']
const id = (n: number) => `${String(n).repeat(8)}-0000-4000-8000-00000000000${n}`
const make = (n: number, cwd = SHOP) => {
  const t = new FakeTranscript(id(n), cwd, `2026-03-0${n}T09:00:00Z`).title(`Session ${n}`)
  t.ask(`Question ${n}`)
  return t.say(`Answer ${n}`)
}
const shown = () => store.projects().map((p) => [p.name, ...p.sessions.map((s) => s.title.slice(-1))].join(' '))
const rows = (table: string, session: string) => store.db.prepare(`SELECT COUNT(*) n FROM ${table} WHERE ${table === 'names' ? 'id' : 'session'} = ?`).get(session)

useHome(() => load(make(1), make(2), make(3), make(4, BLOG)))

it('moves a row right before or after another, and leaves hidden ones where they were', () => {
  const move = (list: string, row: string, to: string, after: boolean) => moveTo([...list], row, to, after).join('')
  expect([move('abcd', 'a', 'c', true), move('abcd', 'd', 'b', false)]).toEqual(['bcad', 'adbc'])
  for (const [row, to] of ['aa', 'xa', 'ax']) expect(move('ab', row!, to!, true)).toBe('ab')
  expect(keepHidden(['a', 'B', 'c', 'D', 'e'], ['D', 'B'])).toEqual(['a', 'D', 'c', 'B', 'e'])
  expect(keepHidden(['a', 'b'], [])).toEqual([])
})

it('keeps an order made by hand, with new work on top, until latest first is asked for', async () => {
  expect(shown()).toEqual(['blog 4', 'shop 3 2 1'])
  store.arrange(SHOP, [id(1), id(3), id(2)])
  store.arrange(PROJECTS, [SHOP, BLOG])
  expect(shown()).toEqual(['shop 1 3 2', 'blog 4'])
  const again = new Store(store.path)
  expect(again.projects()[0]!.sessions.map((s) => s.id)).toEqual([id(1), id(3), id(2)])
  again.close()
  await load(make(5), make(6, '/work/app'))
  expect(shown()).toEqual(['app 6', 'shop 5 1 3 2', 'blog 4'])
  expect(isLatestFirst(project(SHOP).sessions)).toBe(false)
  store.arrange(SHOP, [])
  store.arrange(PROJECTS, [])
  expect(shown()).toEqual(['app 6', 'shop 5 3 2 1', 'blog 4'])
})

describe('deleting', () => {
  it('removes a session everywhere, and neither a sync nor a late answer brings it back', async () => {
    const answer = { id: 'q', sessionId: id(3), question: 'q', answer: 'a', createdAt: 1 }
    store.saveDoc({ sessionId: id(3), markdown: 'doc', createdAt: 1, model: null, entryCount: 1 })
    store.saveQuestion(answer)
    store.deleteSession(id(3))
    for (const table of ['entries', 'files', 'activities', 'docs', 'questions', 'search']) expect(rows(table, id(3))).toEqual({ n: 0 })
    const t = make(3)
    t.ask('More work in it')
    await load(t)
    store.saveQuestion({ ...answer, id: 'late' })
    store.setError(id(3), t.save(root), 'late')
    expect(store.questions(id(3))).toEqual([])
    expect(shown()).toEqual(['blog 4', 'shop 2 1'])
    // What was deleted on purpose is not a gap in a story either.
    expect(findGaps(store, [{ ...project(SHOP).sessions[0]!, forkedFrom: id(3) }], store.projects(), project(SHOP), [root])).toEqual([])
  })

  it('can bring the timeline back, but only what Claude Code still has', async () => {
    rmSync(make(2).save(root))
    await engine.scan()
    store.deleteSession(id(2))
    store.deleteSession(id(3))
    expect(store.info().deletedCount).toBe(2)
    store.restoreDeleted()
    await engine.scan()
    expect(shown()).toEqual(['blog 4', 'shop 3 1'])
    expect(store.info().deletedCount).toBe(0)
  })

  it('removes a project with its plan, stories and unread sessions, and nothing of the others', async () => {
    const data = { model: null, sessionIds: [], offered: [], context: '', refs: [], repeated: [], analysis: {} as never, gaps: [], checks: [], checkedAt: null }
    for (const [story, path] of [['s1', SHOP], ['s2', BLOG]] as const) {
      store.savePlan(path, { type: 'doc', content: [] })
      store.saveStory(story, path, 1, data, [{ kind: 'journey', markdown: 'x' }])
      store.saveStoryDoc(story, 'journey', 'y', 'x', 2)
    }
    store.arrange(PROJECTS, [SHOP, BLOG])
    make(8).save(root)
    store.deleteProject(SHOP, [id(8)])
    store.saveStoryDoc('s1', 'journey', 'late', 'late', 3)
    await engine.scan()
    expect(shown()).toEqual(['blog 4'])
    expect([store.plan(SHOP), store.storyRows(SHOP), store.storyDocs('s1')]).toEqual([null, [], []])
    expect(store.plan(BLOG)).not.toBeNull()
    expect(store.storyDocs('s2')).toMatchObject([{ markdown: 'y', revisions: 1 }])
    await load(make(7))
    expect(shown()).toEqual(['shop 7', 'blog 4'])
  })
})

it('keeps custom names across syncs, until what they name is deleted', async () => {
  store.rename('project', SHOP, 'Grocery Store')
  store.rename('session', id(3), 'Checkout fixes')
  await engine.scan([id(3)])
  expect(project(SHOP)).toMatchObject({ name: 'Grocery Store' })
  expect(project(SHOP).sessions[0]).toMatchObject({ id: id(3), title: 'Checkout fixes', titleSource: 'custom', projectName: 'Grocery Store' })
  store.deleteSession(id(3))
  store.deleteProject(SHOP)
  for (const name of [id(3), SHOP]) expect(rows('names', name)).toEqual({ n: 0 })
})
