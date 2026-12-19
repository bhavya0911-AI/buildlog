import { useId, useState, type ReactNode } from 'react'
import { BracesIcon, ChevronDownIcon, CopyIcon, DownloadIcon, FileTextIcon, ListChecksIcon, MessagesSquareIcon, PlusIcon, Trash2Icon, TriangleAlertIcon, Undo2Icon } from 'lucide-react'
import { Alert, AlertAction, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { toast } from '@/components/ui/toast'
import { StoryEvidence } from '@/components/project/story-evidence'
import { SectionEditor, StorySection } from '@/components/project/story-section'
import { StorySources } from '@/components/project/story-sources'
import { errorText, useAiJob } from '@/hooks/use-ai-job'
import { count, date, time } from '@/lib/format'
import { splitSections, withoutCitations } from '@shared/sections'
import type { ClaudeStatus, Story, StoryCheck, StoryDocKind, StoryExport } from '@shared/types'

type Page = StoryDocKind | 'evidence'
const PAGES: [Page, string][] = [['journey', 'Development journey'], ['case', 'Case study'], ['interview', 'Interview notes'], ['evidence', 'Evidence']]
const NAME = Object.fromEntries(PAGES) as Record<Page, string>
const stamp = (ts: number) => `${date(ts)}, ${time(ts)}`

interface StoryReaderProps {
  story: Story
  projectName: string
  claude: ClaudeStatus | null
  banner: ReactNode
  onVersion: (id: string | undefined) => void
  onReload: () => void
  onNew: () => void
  onOpen: (sessionId: string, entryId?: string) => void
}

export function StoryReader({ story, projectName, claude, banner, onVersion, onReload, onNew, onOpen }: StoryReaderProps) {
  const [page, setPage] = useState<Page>('journey')
  // A case study is made to be shown to others, so its references start hidden.
  const [references, setReferences] = useState<Record<StoryDocKind, boolean>>({ journey: true, case: false, interview: true })
  const [sources, setSources] = useState<number[] | null>(null)
  const [deleting, setDeleting] = useState(false)
  const switchId = useId()
  const doc = page === 'evidence' ? undefined : story.docs.find((d) => d.kind === page)
  const ready = claude?.state === 'ready'

  const attempt = async (run: () => Promise<unknown>, failed: string): Promise<boolean> => {
    try {
      await run()
      onReload()
      return true
    } catch (e) {
      toast.add({ title: failed, description: errorText(e), type: 'error' })
      return false
    }
  }
  const undo = (kind: StoryDocKind) => attempt(() => window.buildlog.undoStoryDoc(story.id, kind), 'Nothing could be undone')
  const exportAs = async (options: StoryExport) => {
    try {
      const path = await window.buildlog.exportStory(story.id, options)
      if (path) toast.add({ title: 'Exported', description: path, type: 'success' })
    } catch (e) {
      toast.add({ title: 'Export failed', description: errorText(e), type: 'error' })
    }
  }
  const copy = async () => {
    if (!doc) return
    await navigator.clipboard.writeText(references[doc.kind] ? doc.markdown : withoutCitations(doc.markdown))
    toast.add({ title: `${NAME[doc.kind]} copied`, type: 'success' })
  }
  const added = [story.newRequests > 0 && count(story.newRequests, 'new request'), story.newSessions > 0 && count(story.newSessions, 'new session')].filter(Boolean).join(' and ')

  return (
    <div className="flex min-h-0 flex-1 flex-col border-t">
      <div className="shrink-0 border-b">
        <div className="flex w-full flex-wrap items-center gap-x-2 pr-4 pl-5 md:pl-8">
          <Tabs value={page} onValueChange={(value) => setPage(value as Page)} className="-ml-2.5 min-w-0 flex-1 overflow-x-auto [scrollbar-width:none]">
            <TabsList variant="line" className="h-10!">
              {PAGES.map(([id, label]) => <TabsTrigger key={id} value={id} className="after:bottom-0!">{label}</TabsTrigger>)}
            </TabsList>
          </Tabs>
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Copy and export" className="text-muted-foreground" />}><DownloadIcon /></DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-60">
              {doc && (
                <>
                  <DropdownMenuGroup>
                    <DropdownMenuLabel>{NAME[doc.kind]}</DropdownMenuLabel>
                    <DropdownMenuItem onClick={() => void copy()}><CopyIcon />Copy text</DropdownMenuItem>
                    <DropdownMenuItem onClick={() => void exportAs({ doc: doc.kind, format: 'markdown', sources: false })}><FileTextIcon />Markdown</DropdownMenuItem>
                    <DropdownMenuItem onClick={() => void exportAs({ doc: doc.kind, format: 'markdown', sources: true })}><ListChecksIcon />Markdown with sources</DropdownMenuItem>
                  </DropdownMenuGroup>
                  <DropdownMenuSeparator />
                </>
              )}
              <DropdownMenuGroup>
                <DropdownMenuLabel>Everything</DropdownMenuLabel>
                <DropdownMenuItem onClick={() => void exportAs({ doc: 'all', format: 'markdown', sources: true })}><FileTextIcon />Markdown</DropdownMenuItem>
                <DropdownMenuItem onClick={() => void exportAs({ doc: 'all', format: 'json', sources: true })}><BracesIcon />JSON</DropdownMenuItem>
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      <div className="scroll-area min-h-0 flex-1" key={page}>
        {banner}
        <div className="w-full max-w-3xl has-[>[data-slot=empty]]:max-w-none px-5 pt-4 pb-28 md:px-8">
          <div className="mb-7 flex min-h-7 flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="ghost" size="sm" className="-ml-2.5 font-normal text-muted-foreground" title={story.model ? `Model: ${story.model}` : undefined} />}>
                Written {stamp(story.createdAt)}<ChevronDownIcon data-icon="inline-end" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-72">
                <DropdownMenuGroup>
                  <DropdownMenuLabel>Versions</DropdownMenuLabel>
                  <DropdownMenuRadioGroup value={story.id} onValueChange={(id) => onVersion(id as string)}>
                    {story.versions.map((v) => (
                      <DropdownMenuRadioItem key={v.id} value={v.id}>
                        <span className="flex-1">{stamp(v.createdAt)}</span>
                        <span className="text-xs text-muted-foreground">{count(v.sessionCount, 'session')}{v.edited ? ', edited' : ''}</span>
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuGroup>
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" onClick={() => setDeleting(true)}><Trash2Icon />Delete this version</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <span className="tabular-nums">{count(story.refs.length, 'request')} in {count(new Set(story.refs.map((r) => r.sessionId)).size, 'session')}</span>
            {doc && (
              <span className="ml-auto flex items-center gap-3">
                {doc.canUndo && <Button variant="ghost" size="xs" onClick={() => void undo(doc.kind)}><Undo2Icon data-icon="inline-start" />Undo</Button>}
                <span className="flex items-center gap-2">
                  <label htmlFor={switchId}>References</label>
                  <Switch id={switchId} size="sm" checked={references[doc.kind]} onCheckedChange={(on) => setReferences({ ...references, [doc.kind]: on })} />
                </span>
              </span>
            )}
          </div>

          {added && (
            <div className="-mt-3 mb-7 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border px-3.5 py-2.5 text-sm">
              <span className="min-w-48 flex-1">{added} since this was written.</span>
              <Button variant="outline" size="xs" onClick={onNew}>Write a new version</Button>
            </div>
          )}

          {page === 'evidence' ? (
            <StoryEvidence story={story} onSources={setSources} />
          ) : doc ? (
            <>
              <Checks story={story} kind={doc.kind} onDismiss={(id) => void attempt(() => window.buildlog.dismissStoryCheck(story.id, id), 'That could not be saved')} />
              <StoryDocument key={doc.kind} story={story} kind={doc.kind} references={references[doc.kind]} canAsk={ready} onSources={setSources} onReload={onReload} onUndo={() => void undo(doc.kind)} attempt={attempt} />
            </>
          ) : (
            <MissingInterview story={story} ready={ready} onReload={onReload} />
          )}
        </div>
      </div>

      <StorySources storyId={story.id} refs={sources} onClose={() => setSources(null)} onOpen={onOpen} />
      <AlertDialog open={deleting} onOpenChange={setDeleting}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this version of the story?</AlertDialogTitle>
            <AlertDialogDescription>The documents written on {stamp(story.createdAt)} and your edits to them will be gone for good. The sessions of {projectName} and other versions stay.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => { setDeleting(false); void attempt(async () => { await window.buildlog.deleteStory(story.id); onVersion(undefined) }, 'The story could not be deleted') }}>Delete version</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

interface StoryDocumentProps {
  story: Story
  kind: StoryDocKind
  references: boolean
  canAsk: boolean
  onSources: (refs: number[]) => void
  onReload: () => void
  onUndo: () => void
  attempt: (run: () => Promise<unknown>, failed: string) => Promise<boolean>
}

function StoryDocument({ story, kind, references, canAsk, onSources, onReload, onUndo, attempt }: StoryDocumentProps) {
  const doc = story.docs.find((d) => d.kind === kind)!
  const sections = splitSections(doc.markdown)
  const [adding, setAdding] = useState(false)
  const { state, start, cancel, reset } = useAiJob(`story-section:${story.id}:${kind}`)
  const at = state.phase === 'running' ? Number(state.input) : null
  const [seen, setSeen] = useState(state.runs)
  if (seen !== state.runs) {
    setSeen(state.runs)
    queueMicrotask(onReload)
  }

  const save = async (index: number, before: string, after: string) => {
    const ok = await attempt(() => window.buildlog.saveStorySection(story.id, kind, index, before, after), 'Your change was not saved')
    if (ok && !after) {
      const id = toast.add({ title: 'Section removed', type: 'success', actionProps: { children: 'Undo', onClick: () => { toast.close(id); onUndo() } } })
    }
    return ok
  }
  return (
    <>
      {state.phase === 'error' && (
        <Alert variant="destructive" className="mb-6">
          <TriangleAlertIcon />
          <AlertTitle>The section was not rewritten</AlertTitle>
          <AlertDescription>{state.message}</AlertDescription>
          <AlertAction><Button variant="outline" size="xs" onClick={reset}>Dismiss</Button></AlertAction>
        </Alert>
      )}
      <article className="flex flex-col gap-9">
        {sections.map((section, index) => (
          <StorySection
            key={`${index}:${section.text}`}
            draftKey={`${story.id}:${kind}:${index}:${section.heading}`}
            section={section}
            edited={doc.editedSections.includes(section.heading ?? '')}
            references={references}
            rewriting={at === index}
            locked={at !== null}
            canAsk={canAsk}
            onSave={(text) => save(index, section.text, text)}
            onRewrite={(instruction) => void start('Rewriting', String(index), (jobId) => window.buildlog.rewriteStorySection(story.id, kind, index, instruction, jobId))}
            onStop={cancel}
            onSources={onSources}
          />
        ))}
        {adding ? (
          <SectionEditor draftKey={`${story.id}:${kind}:new`} text={'## '} label="New section" onSave={(text) => save(sections.length, '', text)} onClose={() => setAdding(false)} />
        ) : (
          <Button variant="ghost" size="sm" className="-ml-2.5 self-start text-muted-foreground" disabled={at !== null} onClick={() => setAdding(true)}><PlusIcon data-icon="inline-start" />Add a section</Button>
        )}
      </article>
    </>
  )
}

function Checks({ story, kind, onDismiss }: { story: Story; kind: StoryDocKind; onDismiss: (id: string) => void }) {
  const open = story.checks.filter((c): c is StoryCheck => c.doc === kind && c.status === 'open')
  if (story.checkedAt === null)
    return (
      <Alert className="mb-7">
        <TriangleAlertIcon className="text-tone-fix" />
        <AlertTitle>Not checked against your sessions</AlertTitle>
        <AlertDescription>Claude wrote this but could not finish comparing it with the original requests. Read it with more care than usual, or write a new version.</AlertDescription>
      </Alert>
    )
  if (!open.length) return null
  return (
    <section className="mb-8 rounded-lg border px-3.5 py-3" aria-label="Statements to look at">
      <h2 className="flex items-center gap-2 text-sm font-medium"><TriangleAlertIcon className="size-4 text-tone-fix" />{open.length === 1 ? 'One statement to look at' : `${open.length} statements to look at`}</h2>
      <ul className="mt-1">
        {open.map((c) => (
          <li key={c.id} className="flex items-start gap-3 border-b py-2.5 text-sm last:border-b-0 last:pb-0">
            <span className="min-w-0 flex-1"><span className="block wrap-break-word">{withoutCitations(c.text).replace(/^#+\s*/, '')}</span><span className="text-muted-foreground">{c.problem}</span></span>
            <Button variant="ghost" size="xs" onClick={() => onDismiss(c.id)}>Dismiss</Button>
          </li>
        ))}
      </ul>
    </section>
  )
}

function MissingInterview({ story, ready, onReload }: { story: Story; ready: boolean; onReload: () => void }) {
  const { state, start, cancel } = useAiJob(`story-interview:${story.id}`)
  const [seen, setSeen] = useState(state.runs)
  if (seen !== state.runs) {
    setSeen(state.runs)
    queueMicrotask(onReload)
  }
  if (state.phase === 'running')
    return <div className="flex items-center gap-2.5 text-sm text-muted-foreground" role="status"><Spinner /><span className="flex-1">Writing and checking the interview notes.</span><Button variant="outline" size="sm" onClick={cancel}>Stop</Button></div>
  return (
    <Empty className="min-h-80">
      <EmptyHeader>
        <EmptyMedia variant="icon"><MessagesSquareIcon /></EmptyMedia>
        <EmptyTitle>No interview notes in this version</EmptyTitle>
        <EmptyDescription>{state.phase === 'error' ? `The notes were not finished. ${state.message}` : 'Claude can write them from the notes it already has. They go to Anthropic through your own Claude Code account.'}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent><Button size="sm" disabled={!ready} onClick={() => void start('Writing', '', (jobId) => window.buildlog.writeInterviewNotes(story.id, jobId))}>Write interview notes</Button></EmptyContent>
    </Empty>
  )
}
