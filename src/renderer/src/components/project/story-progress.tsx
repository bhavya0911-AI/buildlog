import { CheckIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { useTick } from '@/hooks/use-data'
import { count } from '@/lib/format'
import { cn } from '@/lib/utils'
import type { StoryProgress } from '@shared/types'

const STAGES: { id: StoryProgress['stage']; title: string; text: string; part: string }[] = [
  { id: 'read', title: 'Read the sessions', text: 'Every request, in full, from the first one.', part: 'part' },
  { id: 'connect', title: 'Connect what happened', text: 'Follows each feature across sessions and finds the turning points.', part: 'part' },
  { id: 'write', title: 'Write', text: '', part: 'document' },
  { id: 'check', title: 'Check against your sessions', text: 'Compares every section with the requests it refers to.', part: 'group of sections' },
]

const elapsed = (ms: number) => `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`

export function StoryProgressView({ progress, startedAt, interview, onCancel }: { progress: StoryProgress | null; startedAt: number; interview: boolean; onCancel: () => void }) {
  useTick(1_000)
  const at = Math.max(0, STAGES.findIndex((s) => s.id === progress?.stage))
  return (
    <div className="scroll-area min-h-0 flex-1 border-t">
      <div className="w-full max-w-lg px-5 pt-14 pb-24 md:px-8">
        <div className="flex items-baseline gap-3">
          <h2 className="flex-1 text-lg font-semibold">Generating the story</h2>
          <span className="text-sm text-muted-foreground tabular-nums" aria-label="Time so far">{elapsed(Date.now() - startedAt)}</span>
        </div>
        <p className="mt-1 text-sm text-muted-foreground">This takes a few minutes, longer for big projects. You can keep using Buildlog meanwhile.</p>
        <ol className="mt-8 flex flex-col gap-5" aria-live="polite">
          {STAGES.map((stage, index) => {
            const now = index === at
            const done = index < at
            return (
              <li key={stage.id} className="flex gap-3" aria-current={now ? 'step' : undefined}>
                <span className="flex h-5.5 w-4 shrink-0 items-center justify-center">
                  {done ? <CheckIcon aria-label="Done" className="size-4 text-tone-ship" /> : now ? <Spinner className="size-4" /> : <span aria-hidden className="size-1.5 rounded-full bg-border" />}
                </span>
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className={cn('flex items-baseline gap-3 font-medium', !now && !done && 'text-muted-foreground')}>
                    <span className="flex-1">{stage.title}</span>
                    {now && progress && progress.total > 1 && <span className="text-sm font-normal text-muted-foreground tabular-nums">{progress.done} of {count(progress.total, stage.part, stage.id === 'check' ? 'groups of sections' : undefined)}</span>}
                  </span>
                  <span className="text-sm text-muted-foreground">{stage.id === 'write' ? `The development journey${interview ? ', the case study and the interview notes' : ' and the case study'}.` : stage.text}</span>
                </span>
              </li>
            )
          })}
        </ol>
        <Button variant="outline" size="sm" className="mt-9" onClick={onCancel}>Stop</Button>
      </div>
    </div>
  )
}
