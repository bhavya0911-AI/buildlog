import { basename } from 'node:path'
import type { AgentId } from '@shared/chat'
import { titleFrom } from '../transcript/text'
import { NO_PROJECT, type ProjectSummary } from '@shared/types'

interface StartedChat {
  sessionId: string
  projectId: string
  title: string
  startedAt: number
  agent: AgentId
}

/**
 * A session started in the chat is shown at once, before Claude Code has saved it and Buildlog has read it.
 * Once it has been read, the stored one takes its place.
 */
export function withChats(projects: ProjectSummary[], started: StartedChat[]): ProjectSummary[] {
  const known = new Set(projects.flatMap((p) => p.sessions.map((s) => s.id)))
  const missing = started.filter((c) => !known.has(c.sessionId))
  if (!missing.length) return projects
  const list = projects.map((p) => ({ ...p, sessions: [...p.sessions] }))
  for (const chat of missing) {
    let project = list.find((p) => p.id === chat.projectId)
    if (!project) {
      project = { id: chat.projectId, name: chat.projectId === NO_PROJECT ? NO_PROJECT : basename(chat.projectId), path: chat.projectId, updatedAt: chat.startedAt, sessions: [] }
      list.unshift(project)
    }
    project.sessions.unshift({
      id: chat.sessionId, projectId: project.id, projectName: project.name, title: titleFrom(chat.title) || 'New session', titleSource: 'prompt', startedAt: chat.startedAt, updatedAt: chat.startedAt, promptCount: 1, fileCount: 0,
      lastActivity: null, syncState: 'live', syncError: null, lastSyncedAt: 0, sourcePath: '', sourceBytes: 0, forkedFrom: null, claudeVersion: null, gitBranch: null,
      compactions: 0, skippedLines: 0, hasDoc: false, agent: chat.agent, context: null,
    })
    project.updatedAt = Math.max(project.updatedAt, chat.startedAt)
  }
  return list
}
