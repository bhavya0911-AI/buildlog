import { useEffect, useState } from 'react'
import { CopyIcon, FileTextIcon, RefreshCwIcon, TriangleAlertIcon } from 'lucide-react'
import { Alert, AlertAction, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { toast } from '@/components/ui/toast'
import { Markdown } from '@/components/markdown'
import { ClaudeNotice } from '@/components/session/claude-notice'
import type { JobState } from '@/hooks/use-ai-job'
import { count, date, time } from '@/lib/format'
import type { ClaudeStatus, SessionDoc, SessionSummary } from '@shared/types'

interface DocPanelProps {
  session: SessionSummary
  entryCount: number
  claude: ClaudeStatus | null
  job: JobState
  onGenerate: () => void
  onCancel: () => void
  onCheckClaude: () => void
  onRequest: (seq: number) => void
}

export function DocPanel({ session, entryCount, claude, job, onGenerate, onCancel, onCheckClaude, onRequest }: DocPanelProps) {
  const [doc, setDoc] = useState<SessionDoc | null | undefined>(undefined)
  useEffect(() => {
    void window.buildlog.getDoc(session.id).then(setDoc)
  }, [session.id, job.runs])

  const running = job.phase === 'running'
  const behind = doc ? entryCount - doc.entryCount : 0
  const copy = async (text: string) => {
    await navigator.clipboard.writeText(text)
    toast.add({ title: 'Documentation copied', type: 'success' })
  }

  return (
    <div className="scroll-area min-h-0 flex-1 border-t">
      <div className="w-full max-w-3xl has-[>[data-slot=empty]]:max-w-none px-5 pt-6 pb-24 md:px-8">
        {job.phase === 'error' && (
          <Alert variant="destructive" className="mb-6">
            <TriangleAlertIcon />
            <AlertTitle>The documentation was not finished</AlertTitle>
            <AlertDescription>{job.message}</AlertDescription>
            <AlertAction><Button variant="outline" size="xs" onClick={onGenerate}>Try again</Button></AlertAction>
          </Alert>
        )}
        {running ? (
          <>
            <div className="mb-6 flex items-center gap-2.5 text-sm text-muted-foreground" role="status">
              <Spinner />
              <span className="flex-1">{job.message}</span>
              <Button variant="outline" size="sm" onClick={onCancel}>Stop</Button>
            </div>
            {job.text ? (
              <Markdown size="reading" onRequest={onRequest}>{job.text}</Markdown>
            ) : (
              <div className="flex flex-col gap-3">
                <Skeleton className="h-5 w-1/2" /><Skeleton className="h-3.5 w-full" /><Skeleton className="h-3.5 w-11/12" /><Skeleton className="h-3.5 w-3/5" />
              </div>
            )}
          </>
        ) : doc ? (
          <>
            <div className="mb-6 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-muted-foreground">
              <span className="flex-1">
                Written by Claude on {date(doc.createdAt)} at {time(doc.createdAt)} from the recorded history.
                {behind > 0 && <span className="text-tone-fix"> {count(behind, 'newer entry', 'newer entries')} not included.</span>}
              </span>
              <Button variant="ghost" size="sm" onClick={() => void copy(doc.markdown)}><CopyIcon data-icon="inline-start" />Copy</Button>
              <Button variant="outline" size="sm" onClick={onGenerate} disabled={claude?.state !== 'ready'}><RefreshCwIcon data-icon="inline-start" />{behind > 0 ? 'Update' : 'Write again'}</Button>
            </div>
            <Markdown size="reading" onRequest={onRequest}>{doc.markdown}</Markdown>
          </>
        ) : claude && claude.state !== 'ready' ? (
          <ClaudeNotice status={claude} onCheck={onCheckClaude} />
        ) : doc === null ? (
          <Empty className="min-h-96">
            <EmptyHeader>
              <EmptyMedia variant="icon"><FileTextIcon /></EmptyMedia>
              <EmptyTitle>No documentation yet</EmptyTitle>
              <EmptyDescription>Claude can read this session’s history and write it up: every request in order, key decisions, bugs and fixes, the files that changed and where the project ended up.</EmptyDescription>
            </EmptyHeader>
            <EmptyContent><Button size="sm" onClick={onGenerate} disabled={!claude}>Generate documentation</Button></EmptyContent>
          </Empty>
        ) : null}
      </div>
    </div>
  )
}
