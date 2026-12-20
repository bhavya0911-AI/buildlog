import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { projectEntryId, type EntrySummary, type ProjectSummary } from '@shared/types'
import { Store } from '../src/main/db'
import { projectTimeline } from '../src/main/project-timeline'
import { SyncEngine } from '../src/main/sync/engine'
import { POTLUCK, savePotluck } from './potluck'
import { tempDir } from './transcript'

it('interleaves providers by request time with stable keys and original thread coordinates', () => {
  const project = { sessions: ['chatgpt', 'claude', 'antigravity'].map((agent) =>
    ({ agent, id: agent, startedAt: 1, syncState: 'live', forkedFrom: null })) } as ProjectSummary
  const store = {
    entries(sessionId: string, live?: boolean) {
      expect(live).toBe(true)
      const times = sessionId === 'claude' ? [1, 3] : sessionId === 'chatgpt' ? [2, 4] : [2]
      return times.map((ts, i) => ({ id: String(i), sessionId, ts, seq: i + 1, counted: true }) as EntrySummary)
    },
  }
  const rows = projectTimeline(store, project)
  expect(rows.map((e) => e.ts)).toEqual([1, 2, 2, 3, 4])
  expect(rows.map((e) => e.seq)).toEqual([1, 2, 3, 4, 5])
  expect(rows[3]).toMatchObject({ sessionId: 'claude', sourceId: '1', sourceSeq: 2 })
  expect(new Set(rows.map((e) => e.id)).size).toBe(5)
  expect(projectTimeline(store, { ...project, sessions: [...project.sessions].reverse() })).toEqual(rows)
})

it('keeps fork history once, opens original details and searches only the selected project', async () => {
  const home = tempDir()
  const store = new Store(join(home, 'buildlog.db'))
  const engine = new SyncEngine(store, { home, env: {}, autoSync: false })
  try {
    const { fork, sessions } = savePotluck(join(home, '.claude'))
    await engine.scan()
    const project = store.projects().find((p) => p.id === POTLUCK)!
    const rows = projectTimeline(store, project)
    expect(rows.some((row) => row.sessionId === fork.sessionId)).toBe(false)
    expect(new Set(rows.map((row) => row.sessionId)).size).toBe(sessions.length)
    for (const row of rows) expect(store.entry(row.sessionId, row.sourceId)?.prompt).toBe(row.prompt)
    expect(store.searchProject(POTLUCK, 'receipts')).toHaveLength(0)
    const matched = new Set(store.searchProject(POTLUCK, 'salads').map((hit) => projectEntryId(hit.sessionId, hit.entryId)))
    expect(rows.filter((row) => matched.has(row.id))).toHaveLength(1)
  } finally {
    engine.stop()
    store.close()
    rmSync(home, { recursive: true, force: true })
  }
})
