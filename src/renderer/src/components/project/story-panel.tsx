import { useState } from 'react'
import { BookOpenTextIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Blank, Message, Trouble } from '@/components/pieces'
import { StoryProgressView } from '@/components/project/story-progress'
import { StoryReader } from '@/components/project/story-reader'
import { StorySetupView } from '@/components/project/story-setup'
import { ClaudeNotice } from '@/components/session/claude-notice'
import { useLive } from '@/hooks/use-live'
import type { useAiJob } from '@/hooks/use-ai-job'
import type { ClaudeStatus, ProjectSummary, StoryOptions } from '@shared/types'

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
  const [reloads, setReloads] = useState(0)
  const { state } = job

  // A finished run always shows its own result, even if an older version was open.
  const [seenRuns, setSeenRuns] = useState(state.runs)
  if (state.runs !== seenRuns) {
    setSeenRuns(state.runs)
    setVersion(undefined)
  }

  // New requests only change the note about what is not included. The documents stay as they are.
  const { data: story, error } = useLive(project.id, () => window.buildlog.getStory(project.id, version), { again: `${version}:${state.runs}:${reloads}` })

  const generate = (options: StoryOptions) => {
    onChoosing(false)
    void job.start('Reading your sessions', JSON.stringify(options), (jobId) => window.buildlog.generateStory(project.id, options, jobId))
  }

  if (state.phase === 'running') return <StoryProgressView progress={state.progress} startedAt={state.startedAt} interview={(JSON.parse(state.input) as StoryOptions).includeInterview} onCancel={job.cancel} />
  if (choosing && claude && claude.state !== 'ready')
    return <div className="scroll-area min-h-0 flex-1 border-t"><ClaudeNotice status={claude} onCheck={onCheckClaude} onBack={() => onChoosing(false)} /></div>
  if (choosing) return <StorySetupView project={project} onCancel={() => onChoosing(false)} onGenerate={generate} />

  const failed = state.phase === 'error' && (
    <Trouble className="mx-5 mt-6 w-auto max-w-[44rem] md:mx-8" title="The story was not finished" text={
      <>
        {state.message} Parts Claude has already read are kept, so trying again is quicker.
        <span className="mt-2.5 flex gap-2">
          <Button variant="outline" size="xs" onClick={() => generate({ ...(JSON.parse(state.input) as StoryOptions), readAgain: false })}>Try again</Button>
          <Button variant="ghost" size="xs" onClick={() => { job.reset(); onChoosing(true) }}>Change the selection</Button>
        </span>
      </>
    } />
  )

  if (error && !story) return <Message title="The story could not be opened" text={error} />
  if (story === undefined) return <div className="min-h-0 flex-1 border-t" aria-busy="true" />
  if (story)
    return <StoryReader key={story.id} story={story} projectName={project.name} claude={claude} banner={failed} onVersion={setVersion} onReload={() => setReloads((n) => n + 1)} onNew={() => onChoosing(true)} onOpen={onOpen} />
  return (
    <div className="scroll-area min-h-0 flex-1 border-t">
      {failed}
      <Blank icon={BookOpenTextIcon} className="min-h-[60vh]" title="No story yet" text="Claude can read every session in this project and work out how it came to be: the first idea, what changed and why, what went wrong, and who decided what. You get a development journey, a case study and interview notes.">
        <Button size="sm" onClick={() => onChoosing(true)}>Choose sessions</Button>
      </Blank>
    </div>
  )
}
