import { useEffect, useState } from 'react'
import { BookOpenTextIcon, TriangleAlertIcon } from 'lucide-react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Message } from '@/components/home'
import { StoryProgressView } from '@/components/project/story-progress'
import { StoryReader } from '@/components/project/story-reader'
import { StorySetupView } from '@/components/project/story-setup'
import { ClaudeNotice } from '@/components/session/claude-notice'
import { errorText, type useAiJob } from '@/hooks/use-ai-job'
import type { ClaudeStatus, ProjectSummary, Story, StoryOptions } from '@shared/types'

interface StoryPanelProps {
  project: ProjectSummary
  job: ReturnType<typeof useAiJob>
  choosing: boolean
  onChoosing: (choosing: boolean) => void
  claude: ClaudeStatus | null
  onCheckClaude: () => void
  onOpen: (sessionId: string, entryId?: string) => void
}

export function StoryPanel({ project, job, choosing, onChoosing, claude, onCheckClaude, onOpen }: StoryPanelProps) {
  const [version, setVersion] = useState<string | undefined>()
  const [story, setStory] = useState<Story | null | undefined>()
  const [error, setError] = useState<string | null>(null)
  const [reloads, setReloads] = useState(0)
  const { state } = job

  // A finished run always shows its own result, even if an older version was open.
  const [seenRuns, setSeenRuns] = useState(state.runs)
  if (state.runs !== seenRuns) {
    setSeenRuns(state.runs)
    setVersion(undefined)
  }

  useEffect(() => {
    let stopped = false
    const load = () => window.buildlog.getStory(project.id, version).then(
      (next) => {
        if (stopped) return
        setStory(next)
        setError(null)
      },
      (e) => !stopped && setError(errorText(e)),
    )
    void load()
    // New requests only change the note about what is not included. The documents stay as they are.
    let timer: ReturnType<typeof setTimeout> | null = null
    const off = window.buildlog.onChanged(() => {
      timer ??= setTimeout(() => {
        timer = null
        void load()
      }, 1_000)
    })
    return () => {
      stopped = true
      off()
      if (timer) clearTimeout(timer)
    }
  }, [project.id, version, state.runs, reloads])

  const generate = (options: StoryOptions) => {
    onChoosing(false)
    void job.start('Reading your sessions', JSON.stringify(options), (jobId) => window.buildlog.generateStory(project.id, options, jobId))
  }

  if (state.phase === 'running') return <StoryProgressView progress={state.progress} startedAt={state.startedAt} interview={(JSON.parse(state.input) as StoryOptions).includeInterview} onCancel={job.cancel} />
  if (choosing && claude && claude.state !== 'ready')
    return <div className="scroll-area min-h-0 flex-1 border-t"><ClaudeNotice status={claude} onCheck={onCheckClaude} onBack={() => onChoosing(false)} /></div>
  if (choosing) return <StorySetupView project={project} onCancel={() => onChoosing(false)} onGenerate={generate} />

  const failed = state.phase === 'error' && (
    <Alert variant="destructive" className="mx-5 mt-6 w-auto max-w-[44rem] md:mx-8">
      <TriangleAlertIcon />
      <AlertTitle>The story was not finished</AlertTitle>
      <AlertDescription>
        {state.message} Parts Claude has already read are kept, so trying again is quicker.
        <span className="mt-2.5 flex gap-2">
          <Button variant="outline" size="xs" onClick={() => generate({ ...(JSON.parse(state.input) as StoryOptions), readAgain: false })}>Try again</Button>
          <Button variant="ghost" size="xs" onClick={() => { job.reset(); onChoosing(true) }}>Change the selection</Button>
        </span>
      </AlertDescription>
    </Alert>
  )

  if (error && !story) return <Message title="The story could not be opened" text={error} />
  if (story === undefined) return <div className="min-h-0 flex-1 border-t" aria-busy="true" />
  if (story)
    return <StoryReader key={story.id} story={story} projectName={project.name} claude={claude} banner={failed} onVersion={setVersion} onReload={() => setReloads((n) => n + 1)} onNew={() => onChoosing(true)} onOpen={onOpen} />
  return (
    <div className="scroll-area min-h-0 flex-1 border-t">
      {failed}
      <Empty className="min-h-[60vh]">
        <EmptyHeader>
          <EmptyMedia variant="icon"><BookOpenTextIcon /></EmptyMedia>
          <EmptyTitle>No story yet</EmptyTitle>
          <EmptyDescription>Claude can read every session in this project and work out how it came to be: the first idea, what changed and why, what went wrong, and who decided what. You get a development journey, a case study and interview notes.</EmptyDescription>
        </EmptyHeader>
        <EmptyContent><Button size="sm" onClick={() => onChoosing(true)}>Choose sessions</Button></EmptyContent>
      </Empty>
    </div>
  )
}
