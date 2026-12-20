import { projectEntryId, type ProjectEntry, type ProjectSummary } from '@shared/types'
import type { Store } from './db'
import { oldestFirst } from './story/collect'

/** Keep thread coordinates for detail lookups and give the strip its own continuous numbering. */
export function projectTimeline(store: Pick<Store, 'entries'>, project: ProjectSummary): ProjectEntry[] {
  const rows: ProjectEntry[] = []
  const sessions = [...project.sessions].sort((a, b) => oldestFirst(a, b) || a.id.localeCompare(b.id))
  const parents = new Map(sessions.map((s) => [s.id, s.forkedFrom]))
  const seen = new Set<string>()
  for (const session of sessions) {
    // Forks carry the original request IDs. Unrelated threads can reuse an ID.
    let root = session.id
    const path = new Set<string>()
    while (parents.get(root) && !path.has(root)) {
      path.add(root)
      root = parents.get(root)!
    }
    for (const entry of store.entries(session.id, session.syncState === 'live')) {
      if (!entry.counted && entry.kind !== 'shell') continue
      const key = projectEntryId(root, entry.id)
      if (seen.has(key)) continue
      seen.add(key)
      rows.push({ ...entry, id: projectEntryId(session.id, entry.id), sourceId: entry.id, sourceSeq: entry.seq })
    }
  }
  // Stable sort retains the thread's own order for simultaneous requests.
  rows.sort((a, b) => a.ts - b.ts)
  rows.forEach((entry, i) => { entry.seq = i + 1 })
  return rows
}
