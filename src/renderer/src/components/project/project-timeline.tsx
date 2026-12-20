import { useEffect, useMemo, useState } from 'react'
import { Message } from '@/components/home'
import { Timeline } from '@/components/session/timeline'
import { Skeleton } from '@/components/ui/skeleton'
import { useProjectData } from '@/hooks/use-data'
import { projectEntryId, type ProjectSummary } from '@shared/types'

// Return to the same point after following a thread link.
const resumeAt = new Map<string, string>()

interface Props {
  project: ProjectSummary
  onOpen: (sessionId: string, entryId: string) => void
}

export function ProjectTimeline({ project, onOpen }: Props) {
  const { data, error } = useProjectData(project.id, window.buildlog.projectTimeline)
  const [jump] = useState(() => {
    const entryId = resumeAt.get(project.id)
    return entryId ? { entryId, nonce: 1 } : null
  })
  useEffect(() => { resumeAt.delete(project.id) }, [project.id])
  const sources = useMemo(() => {
    const sessions = new Map(project.sessions.map((s) => [s.id, s]))
    const open = (sessionId: string, entryId: string) => {
      resumeAt.set(project.id, projectEntryId(sessionId, entryId))
      onOpen(sessionId, entryId)
    }
    return new Map(data?.map((entry) => [entry.id, { entry, session: sessions.get(entry.sessionId), onOpen: open }]))
  }, [data, project.id, project.sessions, onOpen])

  if (error) return <Message title="Could not load the project timeline" text={error} />
  if (!data) return (
    <div className="space-y-5 border-t px-8 py-6" aria-busy="true" aria-label="Loading project timeline">
      <Skeleton className="h-12 w-full" />
      <Skeleton className="h-24 w-3/4" />
      <Skeleton className="h-24 w-2/3" />
    </div>
  )
  if (!data.length) return <Message title="Nothing recorded yet" text="Synced requests from every thread in this project will appear here." />
  return <Timeline scopeId={project.id} sources={sources} entries={data} jump={jump} />
}
