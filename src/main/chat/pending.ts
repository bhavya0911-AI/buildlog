import { basename } from 'node:path'
import type { AgentId } from '@shared/chat'
import { NO_PROJECT, type ProjectSummary, type SessionSummary } from '@shared/types'

export interface StartedChat {
  sessionId: string
  projectId: string
  forkOf: string | null
  title: string
  startedAt: number
  agent: AgentId
}

const clip = (text: string) => {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > 80 ? `${line.slice(0, 78).trim()}…` : line
}

/**
 * A session started in the chat is shown at once, before Claude Code has saved it and Buildlog has read it.
 * Once it has been read, the stored one takes its place.
 */
export function withChats(projects: ProjectSummary[], started: StartedChat[]): ProjectSummary[] {
  const known = new Set(projects.flatMap((p) => p.sessions.map((s) => s.id)))
  const missing = started.filter((c) => !known.has(c.sessionId))
  // A copy Claude Code has saved is still marked as a copy, even if its transcript does not say so.
  const copies = new Map(started.filter((c) => c.forkOf && known.has(c.sessionId)).map((c) => [c.sessionId, c.forkOf]))
  if (!missing.length && !copies.size) return projects
  const list = projects.map((p) => ({ ...p, sessions: p.sessions.map((s) => (!s.forkedFrom && copies.has(s.id) ? { ...s, forkedFrom: copies.get(s.id)! } : s)) }))
  for (const chat of missing) {
    const original = chat.forkOf ? list.flatMap((p) => p.sessions).find((s) => s.id === chat.forkOf) : undefined
    let project = list.find((p) => p.id === chat.projectId)
    if (!project) {
      project = { id: chat.projectId, name: chat.projectId === NO_PROJECT ? NO_PROJECT : basename(chat.projectId), path: chat.projectId, updatedAt: chat.startedAt, sessions: [] }
      list.unshift(project)
    }
    const session: SessionSummary = {
      id: chat.sessionId, projectId: project.id, projectName: project.name, title: original ? original.title : clip(chat.title) || 'New session', titleSource: 'prompt',
      startedAt: chat.startedAt, updatedAt: chat.startedAt, promptCount: (original?.promptCount ?? 0) + 1, fileCount: original?.fileCount ?? 0, lastActivity: null,
      syncState: 'live', syncError: null, lastSyncedAt: 0, sourcePath: '', sourceBytes: 0, forkedFrom: chat.forkOf, claudeVersion: null, gitBranch: null,
      compactions: 0, skippedLines: 0, hasDoc: false, agent: chat.agent, context: original?.context ?? null,
    }
    project.sessions.unshift(session)
    project.updatedAt = Math.max(project.updatedAt, chat.startedAt)
  }
  return list
}
