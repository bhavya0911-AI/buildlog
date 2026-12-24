import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ChevronDownIcon, ExternalLinkIcon, GitCommitHorizontalIcon, GitPullRequestIcon, RefreshCwIcon, SquareMinusIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { Markdown } from '@/components/markdown'
import { Blank, CHIP, KindChips, Loading, Message, NoMatches, SearchField, Showing } from '@/components/pieces'
import { useWhatsNew } from '@/hooks/use-data'
import { ago, count, dayKey, dayLabel, fullDate, time, whole } from '@/lib/format'
import { LABEL_META, type LabelMeta } from '@/lib/change-types'
import { cn } from '@/lib/utils'
import { CHANGE_KINDS, type Change, type ChangeKind, type GitCommitNews, type ProjectSummary, type PullRequestNews } from '@shared/types'

const KIND_META: Record<ChangeKind, LabelMeta> = {
  new: LABEL_META.new,
  design: LABEL_META.design,
  fixed: LABEL_META.fixed,
  removed: { name: 'Removed', help: 'Things taken out', icon: SquareMinusIcon, text: 'text-tone-quiet', bar: 'bg-tone-quiet' },
}
const LINK = 'rounded-sm text-muted-foreground underline-offset-4 outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring'
const TURN = 'shrink-0 text-subtle transition-transform duration-150 group-data-panel-open:rotate-180 motion-reduce:transition-none'

type Source = 'all' | 'prs' | 'commits'
type Open = (sessionId: string, entryId?: string) => void
type Item = { key: string; ts: number; kind: ChangeKind; text: string } & ({ source: 'prs'; pr: PullRequestNews } | { source: 'commits'; commit: GitCommitNews } | { source: 'sessions'; change: Change })

/** Opening a change leaves this page. Coming back finds the same place and filters. */
interface Place { query: string; kinds: ChangeKind[]; source: Source; top: number }
const START: Place = { query: '', kinds: [], source: 'all', top: 0 }
const places = new Map<string, Place>()

const prItem = (pr: PullRequestNews): Item => ({
  source: 'prs', pr, key: `pr:${pr.number}`, ts: pr.ts, kind: pr.kind,
  text: `#${pr.number} ${pr.title} ${pr.body} ${pr.author} ${pr.headBranch} ${pr.commits.map((c) => `${c.shortHash} ${c.subject} ${c.files.join(' ')}`).join(' ')}`,
})
const commitItem = (commit: GitCommitNews): Item => ({
  source: 'commits', commit, key: `c:${commit.hash}`, ts: commit.ts, kind: commit.kind,
  text: `${commit.shortHash} ${commit.subject} ${commit.body} ${commit.author} ${commit.files.join(' ')}`,
})
const changeItem = (change: Change): Item => ({
  source: 'sessions', change, key: change.entryId, ts: change.ts, kind: change.kind,
  text: `${change.text} ${change.details.map((d) => `${d.title ?? ''} ${d.text}`).join(' ')} ${change.sessionTitle} ${change.files.join(' ')}`,
})

export function WhatsNewPanel({ project, onOpen }: { project: ProjectSummary; onOpen: Open }) {
  const { news, error, syncing, sync, atMost, loadMore } = useWhatsNew(project)
  const scroller = useRef<HTMLDivElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const [{ query, kinds, source }, setPlace] = useState(() => places.get(project.id) ?? START)
  const git = news?.mode !== 'sessions'

  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollTop = places.get(project.id)?.top ?? 0
  }, [project.id, !news])
  useEffect(() => {
    if (!git) return
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key !== 'f') return
      event.preventDefault()
      search.current?.focus()
      search.current?.select()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [git])

  const all = useMemo(() => (!news ? [] : git ? [...news.prs.map(prItem), ...news.commits.map(commitItem)].sort((a, b) => b.ts - a.ts) : news.changes.map(changeItem)), [news, git])
  if (!news) return error ? <Message title="What’s new could not be loaded" text={error} /> : <Loading label="Loading what’s new" />
  if (!git && !all.length) return <div className="flex-1 border-t"><Message title="Nothing new yet" text="New features, design changes and fixes from sessions are listed here." /></div>

  const filter = (next: Partial<Place>) => {
    const place = { query, kinds, source, ...next, top: 0 }
    places.set(project.id, place)
    setPlace(place)
    if (scroller.current) scroller.current.scrollTop = 0
  }
  const clear = () => filter(START)
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const counts = new Map<ChangeKind, number>()
  const days = new Map<string, Item[]>()
  let shown = 0
  for (const item of all) {
    if (source !== 'all' && item.source !== source) continue
    counts.set(item.kind, (counts.get(item.kind) ?? 0) + 1)
    if (kinds.length && !kinds.includes(item.kind)) continue
    if (words.length && !words.every((word) => item.text.toLowerCase().includes(word))) continue
    shown++
    days.set(dayKey(item.ts), [...(days.get(dayKey(item.ts)) ?? []), item])
  }
  const width = git ? 'max-w-4xl' : 'max-w-3xl'

  return (
    <div className="flex min-h-0 flex-1 flex-col border-t">
      <div className="scroll-area-header shrink-0 border-b">
        <div className={cn('flex w-full items-center gap-2 px-5 md:px-8', width, git ? 'min-h-11 flex-wrap py-1.5' : 'h-11')}>
          <SearchField className="w-44 shrink-0" value={query} onChange={(next) => filter({ query: next })} label="Search changes" placeholder={git ? 'Search PRs & commits' : undefined} inputRef={search} leave />
          {git && (
            <ToggleGroup size="sm" spacing={1} value={[source]} onValueChange={([next = 'all']) => filter({ source: next as Source })} aria-label="Filter by source">
              <ToggleGroupItem value="all" className={cn(CHIP, 'gap-1')}>All</ToggleGroupItem>
              {([['prs', 'PRs', GitPullRequestIcon, news.prs], ['commits', 'Commits', GitCommitHorizontalIcon, news.commits]] as const).map(([id, name, Icon, list]) => (
                <ToggleGroupItem key={id} value={id} className={cn(CHIP, 'gap-1')}>
                  <Icon className="size-3.5" />
                  {name}
                  <span className="text-subtle tabular-nums">{whole(list.length)}</span>
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          )}
          <KindChips label="Filter by kind of change" kinds={CHANGE_KINDS} meta={KIND_META} counts={counts} value={kinds} onChange={(next) => filter({ kinds: next })} />
          {git ? (
            <div className="ml-auto flex shrink-0 items-center gap-2">
              {news.fetchedAt !== null && <span className="hidden text-xs text-muted-foreground sm:inline" title={fullDate(news.fetchedAt)}>PRs synced {ago(news.fetchedAt)}</span>}
              <Button size="xs" variant="outline" className="gap-1.5" onClick={sync} disabled={syncing}>
                <RefreshCwIcon className={cn('size-3.5', syncing && 'animate-spin')} />
                {syncing ? 'Syncing…' : 'Sync PRs'}
              </Button>
            </div>
          ) : <span className="ml-auto text-xs text-muted-foreground">Session summary (not a git repository)</span>}
        </div>
      </div>

      <div ref={scroller} onScroll={(e) => places.set(project.id, { query, kinds, source, top: e.currentTarget.scrollTop })} className="scroll-area min-h-0 flex-1">
        <div className={cn('@container w-full px-5 pb-24 has-[>[data-slot=empty]]:max-w-none md:px-8', width)}>
          {git && (error || news.prError) && (
            <div className="mt-3 flex items-center justify-between gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
              <span>{error ?? news.prError}</span>
              <Button size="xs" variant="ghost" onClick={sync} disabled={syncing}>Retry</Button>
            </div>
          )}
          {!all.length && !syncing && (
            <Blank icon={GitCommitHorizontalIcon} title="No commits or pull requests yet" text="Commit history for this repository will appear here, and you can sync pull requests from GitHub.">
              <Button variant="outline" size="sm" onClick={sync}>Sync PRs</Button>
            </Blank>
          )}
          {shown > 0 && (kinds.length > 0 || words.length > 0 || source !== 'all') && <Showing shown={shown} all={all.length} one={git ? 'entry' : 'change'} many={git ? 'entries' : undefined} onClear={clear} />}
          {all.length > 0 && !shown && (
            <NoMatches title="No matching changes" onClear={clear} text={git
              ? words.length ? `Nothing matches “${query.trim()}”.` : 'No commits or pull requests match these filters.'
              : words.length ? `Nothing new matches “${query.trim()}”${kinds.length ? ' with these filters' : ''}.` : 'No change is of this kind.'} />
          )}
          {[...days].map(([key, items]) => (
            <section key={key} aria-label={dayLabel(items[0]!.ts)}>
              <h2 className="sticky top-0 z-10 -mx-2 bg-background px-2 pt-5 pb-2 text-base font-semibold">{dayLabel(items[0]!.ts)}</h2>
              {git ? <div className="flex flex-col gap-2">{items.map((item) => <Row key={item.key} item={item} onOpen={onOpen} />)}</div> : CHANGE_KINDS.map((kind) => {
                const group = items.filter((item) => item.kind === kind)
                return group.length > 0 && (
                  <div key={kind} className="grid grid-cols-[minmax(0,1fr)] pb-4 @lg:grid-cols-[5.5rem_minmax(0,1fr)]">
                    <h3 title={KIND_META[kind].help} className={cn('py-2 text-sm leading-6 font-medium', KIND_META[kind].text)}>{KIND_META[kind].name}</h3>
                    <ul>{group.map((item) => <Row key={item.key} item={item} onOpen={onOpen} />)}</ul>
                  </div>
                )
              })}
            </section>
          ))}
          {git && news.hasMore && (
            <div className="pt-5">
              {atMost ? <p className="text-sm text-muted-foreground">Showing the latest {whole(atMost)} commits.</p> : <Button variant="outline" size="sm" onClick={loadMore}>Show more commits</Button>}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

const Row = ({ item, onOpen }: { item: Item; onOpen: Open }) =>
  item.source === 'prs' ? <PrCard pr={item.pr} onOpen={onOpen} /> : item.source === 'commits' ? <CommitCard commit={item.commit} onOpen={onOpen} /> : <SessionChange change={item.change} onOpen={onOpen} />

/** Opens the session a commit or pull request came from. */
function SessionLink({ from, onOpen, className, titled }: { from: { sessionId: string | null; entryId: string | null; sessionTitle?: string | null }; onOpen: Open; className: string; titled?: boolean }) {
  if (!from.sessionId) return null
  return (
    <button type="button" title={titled ? from.sessionTitle ?? 'Open linked session' : undefined} onClick={() => onOpen(from.sessionId!, from.entryId ?? undefined)} className={className}>
      {from.entryId ? 'Open request' : 'Open session'}
    </button>
  )
}

const Lines = ({ of: { additions, deletions }, children }: { of: { additions: number; deletions: number }; children?: ReactNode }) => (additions > 0 || deletions > 0) && (
  <span className="text-xs text-muted-foreground tabular-nums">
    <span className="text-added">+{whole(additions)}</span>{' '}
    <span className="text-removed">−{whole(deletions)}</span>
    {children}
  </span>
)

function PrCard({ pr, onOpen }: { pr: PullRequestNews; onOpen: Open }) {
  const kind = KIND_META[pr.kind]
  const [name, look] = pr.state === 'MERGED' ? ['Merged', 'border-added/25 bg-added-soft text-added']
    : pr.state === 'CLOSED' ? ['Closed', 'border-border bg-muted text-muted-foreground']
    : ['Open', 'border-primary/25 bg-primary/10 text-primary']
  const body = pr.body.split('\n').filter((line) => !/^\s*(<!--|🤖)/.test(line)).join('\n').trim()
  const commits = pr.commits.length
  return (
    <div className="rounded-lg border bg-card/60 px-3.5 py-2.5">
      <div className="flex flex-wrap items-start gap-2">
        <span className={cn('mt-0.5 inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium', look)}>
          <GitPullRequestIcon className="size-3" />
          {pr.isDraft ? 'Draft' : name}
        </span>
        <span className="mt-0.5 font-mono text-xs text-muted-foreground">#{pr.number}</span>
        <span className="min-w-0 flex-1 text-sm leading-6 font-medium wrap-break-word">{pr.title}</span>
        <span className={cn('mt-1 text-xs font-medium', kind.text)}>{kind.name}</span>
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        {pr.headBranch && pr.baseBranch && <span className="font-mono text-[11px]">{pr.headBranch} → {pr.baseBranch}</span>}
        {pr.author && <span>by {pr.author}</span>}
        <span title={fullDate(pr.ts)}>{time(pr.ts)}</span>
        <Lines of={pr}>{pr.changedFiles > 0 ? ` · ${count(pr.changedFiles, 'file')}` : ''}</Lines>
        {commits > 0 && <span>{count(commits, 'commit')}</span>}
        <span className="ml-auto flex items-center gap-3">
          <SessionLink from={pr} onOpen={onOpen} titled className={cn(LINK, 'text-xs font-medium text-foreground/80')} />
          {pr.url && <button type="button" onClick={() => window.open(pr.url, '_blank', 'noopener,noreferrer')} className={cn(LINK, 'inline-flex items-center gap-1 text-xs')}>GitHub<ExternalLinkIcon className="size-3" /></button>}
        </span>
      </div>
      {(body || commits > 0) && (
        <Collapsible className="mt-2">
          <CollapsibleTrigger className="group flex items-center gap-1.5 rounded-sm text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
            <ChevronDownIcon className="size-3.5 transition-transform duration-150 group-data-panel-open:rotate-180 motion-reduce:transition-none" />
            Details{commits ? ` & ${count(commits, 'commit')}` : ''}
          </CollapsibleTrigger>
          <CollapsibleContent className="mt-2 flex flex-col gap-2.5 border-t pt-2.5 text-xs text-muted-foreground">
            {body && <Markdown size="compact" className="text-foreground/85">{body}</Markdown>}
            {commits > 0 && (
              <ul className="flex flex-col gap-1.5">
                {pr.commits.map((c) => (
                  <li key={c.hash} className="flex flex-wrap items-baseline gap-2">
                    <span className="font-mono text-[11px] text-muted-foreground">{c.shortHash}</span>
                    <span className="min-w-0 flex-1 text-foreground/90 wrap-break-word">{c.subject}</span>
                    <SessionLink from={c} onOpen={onOpen} className="text-[11px] text-muted-foreground underline-offset-4 hover:text-foreground hover:underline" />
                  </li>
                ))}
              </ul>
            )}
          </CollapsibleContent>
        </Collapsible>
      )}
    </div>
  )
}

const MOST_FILES = 12

function CommitCard({ commit, onOpen }: { commit: GitCommitNews; onOpen: Open }) {
  const kind = KIND_META[commit.kind]
  const more = commit.files.length - MOST_FILES
  const title = (
    <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-2 text-left">
      <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">{commit.shortHash}</span>
      <span className="min-w-0 flex-1 text-sm leading-6 font-normal wrap-break-word">{commit.subject}</span>
      <span className={cn('text-xs font-medium', kind.text)}>{kind.name}</span>
      <Lines of={commit} />
      <span className="text-xs text-subtle" title={fullDate(commit.ts)}>{time(commit.ts)}</span>
    </div>
  )
  const link = <SessionLink from={commit} onOpen={onOpen} titled className={cn(LINK, 'shrink-0 text-xs')} />
  if (!commit.body && !commit.files.length) return <div className="flex items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-muted/50">{title}{link}</div>
  return (
    <Collapsible className="rounded-lg px-2 py-1.5 transition-colors hover:bg-muted/35">
      <div className="flex items-center gap-2">
        <CollapsibleTrigger className="group flex min-w-0 flex-1 items-center gap-2 text-left outline-none">{title}<ChevronDownIcon className={cn('size-4', TURN)} /></CollapsibleTrigger>
        {link}
      </div>
      <CollapsibleContent className="pt-2 pl-2 text-xs text-muted-foreground">
        {commit.body && <p className="mb-2 max-w-prose whitespace-pre-wrap leading-5 text-foreground/85 wrap-break-word">{commit.body}</p>}
        {commit.files.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {commit.files.slice(0, MOST_FILES).map((file) => <span key={file} className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px]">{file}</span>)}
            {more > 0 && <span className="px-1 py-0.5 text-[11px]">+{more} more</span>}
          </div>
        )}
      </CollapsibleContent>
    </Collapsible>
  )
}

function SessionChange({ change, onOpen }: { change: Change; onOpen: Open }) {
  const title = <span className="min-w-0 flex-1 text-base leading-6 font-normal wrap-break-word">{change.text}</span>
  const source = <button type="button" title={`${change.sessionTitle}, ${fullDate(change.ts)}`} onClick={() => onOpen(change.sessionId, change.entryId)} className={cn(LINK, 'text-sm')}>Open the request</button>
  if (!change.details.length) return <li className="flex items-baseline gap-4 py-2">{title}<span className="shrink-0">{source}</span></li>
  return (
    <li>
      <Collapsible>
        <CollapsibleTrigger className="group -mx-2 flex w-[calc(100%+1rem)] items-start gap-3 rounded-lg px-2 py-2 text-left outline-none transition-colors duration-100 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
          {title}
          <ChevronDownIcon className={cn('mt-1 size-4', TURN)} />
        </CollapsibleTrigger>
        <CollapsibleContent>
          <ul className="flex max-w-prose flex-col gap-2 pt-0.5 pr-7 pb-2 text-sm leading-5 text-muted-foreground">
            {change.details.map((detail) => (
              <li key={detail.text} className="wrap-break-word">
                {detail.title && <span className="font-medium text-foreground">{detail.title}. </span>}
                {detail.text}
              </li>
            ))}
            <li className="pt-1">{source}</li>
          </ul>
        </CollapsibleContent>
      </Collapsible>
    </li>
  )
}
