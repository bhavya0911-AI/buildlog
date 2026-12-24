import { expect, it } from 'vitest'
import { projectEntryId, type EntrySummary, type ProjectSummary } from '../src/shared/types'
import { projectTimeline } from '../src/main/project-timeline'
import { engine, project, root, store, useHome } from './home'
import { POTLUCK, savePotluck } from './potluck'

useHome()

it('interleaves providers by request time with stable keys and original thread coordinates', () => {
  const sessions = ['chatgpt', 'claude', 'antigravity'].map((agent) => ({ agent, id: agent, startedAt: 1, syncState: 'live', forkedFrom: null }))
  const times: Record<string, number[]> = { claude: [1, 3], chatgpt: [2, 4], antigravity: [2] }
  const fake = { entries: (sessionId: string, live?: boolean) => (live ? times[sessionId]! : []).map((ts, i) => ({ id: String(i), sessionId, ts, seq: i + 1, counted: true }) as EntrySummary) }
  const timeline = (list: object[]) => projectTimeline(fake, { sessions: list } as ProjectSummary)
  const rows = timeline(sessions)
  expect(rows.map((e) => [e.seq, e.ts])).toEqual([[1, 1], [2, 2], [3, 2], [4, 3], [5, 4]])
  expect(rows[3]).toMatchObject({ sessionId: 'claude', sourceId: '1', sourceSeq: 2 })
  expect(new Set(rows.map((e) => e.id)).size).toBe(5)
  expect(timeline(sessions.toReversed())).toEqual(rows)
})

it('keeps fork history once, opens original details and searches only the selected project', async () => {
  const { sessions } = savePotluck(root)
  await engine.scan()
  const rows = projectTimeline(store, project(POTLUCK))
  expect([...new Set(rows.map((row) => row.sessionId))].sort()).toEqual(sessions.map((s) => s.sessionId).sort())
  for (const row of rows) expect(store.entry(row.sessionId, row.sourceId)?.prompt).toBe(row.prompt)
  expect(store.searchProject(POTLUCK, 'receipts')).toHaveLength(0)
  const matched = new Set(store.searchProject(POTLUCK, 'salads').map((hit) => projectEntryId(hit.sessionId, hit.entryId)))
  expect(rows.filter((row) => matched.has(row.id))).toHaveLength(1)
})
