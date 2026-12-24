import { readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { PROJECTS, Store } from '../src/main/db'
import { findGaps, findLostSessions } from '../src/main/story/collect'
import { SyncEngine } from '../src/main/sync/engine'
import { isLatestFirst, moveTo } from '../src/renderer/src/lib/reorder'
import { FakeTranscript, tempDir } from './transcript'

let dir: string
let root: string
let store: Store
let engine: SyncEngine
const id = (n: number) => `${String(n).repeat(8)}-0000-4000-8000-00000000000${n}`
const make = (n: number, cwd: string, day: number) => {
  const t = new FakeTranscript(id(n), cwd, `2026-03-0${day}T09:00:00Z`).title(`Session ${n}`)
  t.ask(`Question ${n}`)
  t.say(`Answer ${n}`)
  return t
}
const shown = () => store.projects().map((p) => [p.name, ...p.sessions.map((s) => s.title.slice(-1))].join(' '))

beforeEach(async () => {
  dir = tempDir()
  root = join(dir, '.claude')
  store = new Store(join(dir, 'test.db'))
  engine = new SyncEngine(store, { home: dir, env: {}, autoSync: false })
  make(1, '/work/shop', 1).save(root)
  make(2, '/work/shop', 2).save(root)
  make(3, '/work/shop', 3).save(root)
  make(4, '/work/blog', 4).save(root)
  await engine.scan()
})
afterEach(() => {
  engine.stop()
  store.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('moving a row', () => {
  it('puts it right before or after another', () => {
    expect(moveTo(['a', 'b', 'c', 'd'], 'a', 'c', true)).toEqual(['b', 'c', 'a', 'd'])
    expect(moveTo(['a', 'b', 'c', 'd'], 'd', 'b', false)).toEqual(['a', 'd', 'b', 'c'])
    expect(moveTo(['a', 'b'], 'a', 'a', true)).toEqual(['a', 'b'])
    expect(moveTo(['a', 'b'], 'x', 'a', true)).toEqual(['a', 'b'])
    expect(moveTo(['a', 'b'], 'a', 'x', true)).toEqual(['a', 'b'])
  })
})

describe('an order made by hand', () => {
  it('starts with the latest first and keeps what was moved', async () => {
    expect(shown()).toEqual(['blog 4', 'shop 3 2 1'])
    store.arrange('/work/shop', [id(1), id(3), id(2)])
    store.arrange(PROJECTS, ['/work/shop', '/work/blog'])
    expect(shown()).toEqual(['shop 1 3 2', 'blog 4'])
    const again = new Store(store.path)
    expect(again.projects()[0]!.sessions.map((s) => s.id)).toEqual([id(1), id(3), id(2)])
    again.close()
  })

  it('puts new sessions and projects on top, and goes back to latest first when asked', async () => {
    store.arrange('/work/shop', [id(1), id(3), id(2)])
    store.arrange(PROJECTS, ['/work/shop', '/work/blog'])
    make(5, '/work/shop', 5).save(root)
    make(6, '/work/app', 6).save(root)
    await engine.scan()
    expect(shown()).toEqual(['app 6', 'shop 5 1 3 2', 'blog 4'])
    expect(isLatestFirst(store.projects()[1]!.sessions)).toBe(false)
    store.arrange('/work/shop', [])
    store.arrange(PROJECTS, [])
    expect(shown()).toEqual(['app 6', 'shop 5 3 2 1', 'blog 4'])
  })
})

describe('deleting', () => {
  it('removes a session everywhere, leaves the transcript alone, and does not sync it again', async () => {
    const t = make(3, '/work/shop', 3)
    const path = t.save(root)
    await engine.scan()
    const before = readFileSync(path)
    store.saveDoc({ sessionId: id(3), markdown: 'doc', createdAt: 1, model: null, entryCount: 1 })
    store.saveQuestion({ id: 'q', sessionId: id(3), question: 'q', answer: 'a', createdAt: 1 })
    store.deleteSession(id(3))
    expect(shown()).toEqual(['blog 4', 'shop 2 1'])
    expect(store.search('Question 3').filter((h) => h.sessionId === id(3))).toEqual([])
    for (const table of ['entries', 'files', 'activities', 'docs', 'questions', 'search']) expect(store.db.prepare(`SELECT COUNT(*) n FROM ${table} WHERE session = ?`).get(id(3))).toEqual({ n: 0 })
    t.ask('More work in it')
    t.save(root)
    await engine.scan([id(3)])
    expect(shown()).toEqual(['blog 4', 'shop 2 1'])
    expect(readFileSync(path).length).toBeGreaterThan(before.length)
    // An answer that arrives too late is not kept either.
    store.saveQuestion({ id: 'late', sessionId: id(3), question: 'q', answer: 'a', createdAt: 1 })
    store.setError(id(3), path, 'late')
    expect(store.questions(id(3))).toEqual([])
    expect(shown()).toEqual(['blog 4', 'shop 2 1'])
  })

  it('can bring the timeline back, but only what Claude Code still has', async () => {
    rmSync(make(2, '/work/shop', 2).save(root))
    await engine.scan()
    store.deleteSession(id(2))
    store.deleteSession(id(3))
    expect(store.info().deletedCount).toBe(2)
    store.restoreDeleted()
    await engine.scan()
    expect(shown()).toEqual(['blog 4', 'shop 3 1'])
    expect(store.entries(id(3))).toHaveLength(1)
    expect(store.info().deletedCount).toBe(0)
  })

  it('removes a project with its plan and stories, and nothing of the others', async () => {
    const plan = { type: 'doc' as const, content: [] }
    const data = { model: null, sessionIds: [], offered: [], context: '', refs: [], repeated: [], analysis: {} as never, gaps: [], checks: [], checkedAt: null }
    for (const [story, project] of [['s1', '/work/shop'], ['s2', '/work/blog']] as const) {
      store.savePlan(project, plan as never)
      store.saveStory(story, project, 1, data, [{ kind: 'journey', markdown: 'x' }])
      store.saveStoryDoc(story, 'journey', 'y', 'x', 2)
    }
    store.arrange(PROJECTS, ['/work/shop', '/work/blog'])
    store.deleteProject('/work/shop')
    await engine.scan()
    expect(shown()).toEqual(['blog 4'])
    expect(store.plan('/work/shop')).toBeNull()
    expect(store.storyRows('/work/shop')).toEqual([])
    expect(store.storyDocs('s1')).toEqual([])
    store.saveStoryDoc('s1', 'journey', 'late', 'late', 3)
    expect(store.storyDocs('s1')).toEqual([])
    expect(store.plan('/work/blog')).not.toBeNull()
    expect(store.storyDocs('s2')).toMatchObject([{ markdown: 'y', revisions: 1 }])
    make(7, '/work/shop', 7).save(root)
    await engine.scan()
    expect(shown()).toEqual(['shop 7', 'blog 4'])
  })

  it('does not bring back a session of a removed project that was not read before', async () => {
    make(8, '/work/shop', 8).save(root)
    store.deleteProject('/work/shop', [id(8)])
    await engine.scan()
    expect(shown()).toEqual(['blog 4'])
  })

  it('does not call a deleted session a gap in a story', () => {
    store.deleteSession(id(3))
    const all = store.projects()
    const shop = all.find((p) => p.name === 'shop')!
    expect(findGaps(store, [{ ...shop.sessions[0]!, forkedFrom: id(3) }], all, findLostSessions([root], shop, store.deletedSessions()))).toEqual([])
  })
})

describe('renaming', () => {
  it('keeps custom project and session names across re-syncs and reflects them in search', async () => {
    store.rename('project', '/work/shop', 'Grocery Store')
    store.rename('session', id(3), 'Checkout fixes')
    await engine.scan([id(3)])
    const project = store.projects().find((p) => p.id === '/work/shop')!
    expect(project.name).toBe('Grocery Store')
    expect(project.sessions[0]).toMatchObject({ id: id(3), title: 'Checkout fixes', titleSource: 'custom', projectName: 'Grocery Store' })
    // Search returns sessions by id. Their names come from the same list the sidebar shows.
    expect(store.search('Question 3').map((m) => m.sessionId)).toContain(id(3))
    store.deleteSession(id(3))
    expect(store.db.prepare("SELECT COUNT(*) n FROM names WHERE kind = 'session' AND id = ?").get(id(3))).toEqual({ n: 0 })
    store.deleteProject('/work/shop')
    expect(store.db.prepare("SELECT COUNT(*) n FROM names WHERE kind = 'project' AND id = ?").get('/work/shop')).toEqual({ n: 0 })
  })
})
