import { useEffect, useState } from 'react'
import { ChevronRightIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { EntryDetails } from '@/components/session/entry-details'
import { errorText } from '@/hooks/use-ai-job'
import { count, date, time } from '@/lib/format'
import type { StorySource } from '@shared/types'

interface StorySourcesProps {
  storyId: string
  /** The requests to show, or null when closed. */
  refs: number[] | null
  onClose: () => void
  onOpen: (sessionId: string, entryId?: string) => void
}

/** The original requests behind a statement: what was asked, what Claude did and which files changed. */
export function StorySources({ storyId, refs, onClose, onOpen }: StorySourcesProps) {
  // Keeps the content in place while the panel slides away.
  const [shown, setShown] = useState<number[]>([])
  if (refs && refs !== shown) setShown(refs)
  const [loaded, setLoaded] = useState<{ refs: number[]; sources: StorySource[]; error: string | null } | null>(null)
  useEffect(() => {
    if (!shown.length) return
    let stopped = false
    window.buildlog.getStorySources(storyId, shown).then(
      (sources) => !stopped && setLoaded({ refs: shown, sources, error: null }),
      (e) => !stopped && setLoaded({ refs: shown, sources: [], error: errorText(e) }),
    )
    return () => void (stopped = true)
  }, [storyId, shown])
  const ready = loaded?.refs === shown ? loaded : null

  return (
    <Sheet open={refs !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-[min(40rem,92vw)]! max-w-none! gap-0">
        <SheetHeader className="border-b px-5 py-3.5">
          <SheetTitle>{shown.length === 1 ? `Request ${shown[0]}` : count(shown.length, 'source')}</SheetTitle>
          <SheetDescription>From the original Claude Code conversation</SheetDescription>
        </SheetHeader>
        <div className="scroll-area min-h-0 flex-1 px-5 pb-10">
          {!ready && <div className="flex flex-col gap-2 pt-5" aria-busy="true"><Skeleton className="h-4 w-2/3" /><Skeleton className="h-3.5 w-full" /></div>}
          {ready?.error && <p className="pt-5 text-sm text-destructive">{ready.error}</p>}
          <ul key={shown.join()}>
            {ready?.sources.map((source) => <Source key={source.ref.n} source={source} startOpen={shown.length === 1} onOpen={onOpen} />)}
          </ul>
        </div>
      </SheetContent>
    </Sheet>
  )
}

function Source({ source: { ref, entry }, startOpen, onOpen }: { source: StorySource; startOpen: boolean; onOpen: StorySourcesProps['onOpen'] }) {
  const [open, setOpen] = useState(startOpen)
  return (
    <li className="border-b py-4 last:border-b-0">
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <span className="font-medium text-foreground tabular-nums">#{ref.n}</span>
        <span className="tabular-nums">{date(ref.ts)}, {time(ref.ts)}</span>
        <span className="min-w-0 flex-1 truncate" title={ref.sessionTitle}>{ref.sessionTitle}</span>
        {entry && <Button variant="outline" size="xs" onClick={() => onOpen(ref.sessionId, ref.entryId)}>Open in timeline</Button>}
      </div>
      <p className="mt-1.5 text-base font-medium wrap-break-word">{entry?.prompt || ref.prompt || 'An image without text'}</p>
      {entry ? (
        <Collapsible open={open} onOpenChange={setOpen}>
          {!open && <p className="mt-1 line-clamp-3 text-sm text-muted-foreground">{entry.summary}</p>}
          <CollapsibleTrigger className="group/row mt-1.5 inline-flex items-center gap-1 rounded-sm text-sm text-link outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <ChevronRightIcon className="size-3.5 transition-transform duration-150 ease-out group-data-panel-open/row:rotate-90" />
            {open ? 'Hide details' : `What Claude did${entry.fileCount ? `, ${count(entry.fileCount, 'file')} changed` : ''}`}
          </CollapsibleTrigger>
          <CollapsibleContent><EntryDetails entry={entry} onRequest={() => {}} promptShown /></CollapsibleContent>
        </Collapsible>
      ) : (
        <p className="mt-1 text-sm text-muted-foreground">This session is not in Buildlog any more. Only the start of the request was kept with the story.</p>
      )}
    </li>
  )
}
