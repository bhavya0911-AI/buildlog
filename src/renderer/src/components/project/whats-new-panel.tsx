import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ChevronDownIcon, ListFilterIcon, SearchIcon, SquareMinusIcon, XIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '@/components/ui/input-group'
import { Skeleton } from '@/components/ui/skeleton'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { Message } from '@/components/home'
import { useWhatsNew } from '@/hooks/use-data'
import { count, dayKey, dayLabel, fullDate } from '@/lib/format'
import { LABEL_META, type LabelMeta } from '@/lib/change-types'
import { cn } from '@/lib/utils'
import { CHANGE_KINDS, type Change, type ChangeKind, type ProjectSummary } from '@shared/types'

const KIND_META: Record<ChangeKind, LabelMeta> = {
  new: LABEL_META.new,
  design: LABEL_META.design,
  fixed: LABEL_META.fixed,
  removed: { name: 'Removed', help: 'Things taken out', icon: SquareMinusIcon, text: 'text-tone-quiet', bar: 'bg-tone-quiet' },
}

interface Place {
  query: string
  kinds: ChangeKind[]
  top: number
}
/** Opening a change leaves this page. Coming back finds the same place and filters. */
const places = new Map<string, Place>()

interface WhatsNewPanelProps {
  project: ProjectSummary
  onOpen: (sessionId: string, entryId: string) => void
}

export function WhatsNewPanel({ project, onOpen }: WhatsNewPanelProps) {
  const { changes, error } = useWhatsNew(project.id)
  if (!changes) {
    if (error) return <Message title="What’s new could not be loaded" text={error} />
    return (
      <div className="flex w-full max-w-3xl flex-1 flex-col gap-4 border-t px-5 pt-16 md:px-8" aria-busy="true" aria-label="Loading what’s new">
        {['w-1/2', 'w-2/3', 'w-2/5'].map((width) => <Skeleton key={width} className={`h-5 ${width}`} />)}
      </div>
    )
  }
  if (!changes.length) return <div className="flex-1 border-t"><Message title="Nothing new yet" text="New features, design changes and fixes are listed here. Questions, setup and publishing are left out." /></div>
  return <WhatsNew projectId={project.id} changes={changes} onOpen={onOpen} />
}

function WhatsNew({ projectId, changes, onOpen }: { projectId: string; changes: Change[]; onOpen: WhatsNewPanelProps['onOpen'] }) {
  const before = places.get(projectId)
  const scroller = useRef<HTMLDivElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState(before?.query ?? '')
  const [kinds, setKinds] = useState<ChangeKind[]>(before?.kinds ?? [])
  const remember = (patch: Partial<Place>) => places.set(projectId, { query, kinds, top: 0, ...patch })
  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollTop = places.get(projectId)?.top ?? 0
  }, [projectId])

  const filter = (next: { query?: string; kinds?: ChangeKind[] }) => {
    if (next.query !== undefined) setQuery(next.query)
    if (next.kinds) setKinds(next.kinds)
    remember(next)
    // New results start at the top.
    if (scroller.current) scroller.current.scrollTop = 0
  }
  const clear = () => filter({ query: '', kinds: [] })

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key !== 'f') return
      event.preventDefault()
      search.current?.focus()
      search.current?.select()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const counts = useMemo(() => {
    const map = new Map<ChangeKind, number>()
    for (const change of changes) map.set(change.kind, (map.get(change.kind) ?? 0) + 1)
    return map
  }, [changes])
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const shown = changes.filter((c) => {
    if (kinds.length && !kinds.includes(c.kind)) return false
    const text = `${c.text} ${c.details.map((d) => `${d.title ?? ''} ${d.text}`).join(' ')} ${c.sessionTitle} ${c.files.join(' ')}`.toLowerCase()
    return words.every((word) => text.includes(word))
  })
  const filtering = kinds.length > 0 || words.length > 0
  const days = new Map<string, Change[]>()
  for (const change of shown) days.set(dayKey(change.ts), [...(days.get(dayKey(change.ts)) ?? []), change])

  return (
    <div className="flex min-h-0 flex-1 flex-col border-t">
      <div className="scroll-area-header shrink-0 border-b">
        <div className="flex h-11 w-full max-w-3xl items-center gap-2 px-5 md:px-8">
          <InputGroup className="h-7 w-44 shrink-0">
            <InputGroupAddon><SearchIcon /></InputGroupAddon>
            <InputGroupInput
              ref={search}
              value={query}
              aria-label="Search changes"
              placeholder="Search changes"
              onChange={(e) => filter({ query: e.target.value })}
              onKeyDown={(e) => {
                if (e.key !== 'Escape') return
                filter({ query: '' })
                e.currentTarget.blur()
              }}
            />
            {query && <InputGroupAddon align="inline-end"><InputGroupButton size="icon-xs" aria-label="Clear search" onClick={() => filter({ query: '' })}><XIcon /></InputGroupButton></InputGroupAddon>}
          </InputGroup>
          <div className="no-scrollbar min-w-0 flex-1 scroll-fade-e scroll-fade-e-8 overflow-x-auto">
            <ToggleGroup multiple size="sm" spacing={1} value={kinds} onValueChange={(value) => filter({ kinds: value as ChangeKind[] })} aria-label="Filter by kind of change">
              {CHANGE_KINDS.filter((kind) => counts.has(kind)).map((kind) => {
                const { icon: Icon, name, text, help } = KIND_META[kind]
                return (
                  <ToggleGroupItem key={kind} value={kind} title={help} className="gap-1.5 px-2 text-xs font-normal text-muted-foreground aria-pressed:font-medium aria-pressed:text-foreground">
                    <Icon data-icon="inline-start" className={kinds.includes(kind) ? text : undefined} />
                    {name}
                    <span className="text-subtle tabular-nums">{counts.get(kind)}</span>
                  </ToggleGroupItem>
                )
              })}
            </ToggleGroup>
          </div>
        </div>
      </div>

      <div ref={scroller} onScroll={(e) => remember({ top: e.currentTarget.scrollTop })} className="scroll-area min-h-0 flex-1">
        <div className="@container w-full max-w-3xl has-[>[data-slot=empty]]:max-w-none px-5 pb-24 md:px-8">
          {filtering && shown.length > 0 && (
            <p className="flex items-center gap-2 pt-3 text-sm text-muted-foreground">
              Showing {shown.length} of {count(changes.length, 'change')}
              <Button variant="link" size="xs" className="px-0 text-link" onClick={clear}>Clear filters</Button>
            </p>
          )}
          {shown.length === 0 && (
            <Empty className="min-h-80">
              <EmptyHeader>
                <EmptyMedia variant="icon"><ListFilterIcon /></EmptyMedia>
                <EmptyTitle>No matching changes</EmptyTitle>
                <EmptyDescription>{words.length ? `Nothing new matches “${query.trim()}”${kinds.length ? ' with these filters' : ''}.` : 'No change is of this kind.'}</EmptyDescription>
              </EmptyHeader>
              <EmptyContent><Button variant="outline" size="sm" onClick={clear}>Clear filters</Button></EmptyContent>
            </Empty>
          )}
          {[...days].map(([key, day]) => (
            <section key={key} aria-label={dayLabel(day[0]!.ts)}>
              <h2 className="sticky top-0 z-10 -mx-2 bg-background px-2 pt-5 pb-2 text-base font-semibold">{dayLabel(day[0]!.ts)}</h2>
              {CHANGE_KINDS.map((kind) => {
                const group = day.filter((c) => c.kind === kind)
                return group.length > 0 && <Group key={kind} kind={kind} changes={group} onOpen={onOpen} />
              })}
            </section>
          ))}
        </div>
      </div>
    </div>
  )
}

function Group({ kind, changes, onOpen }: { kind: ChangeKind; changes: Change[]; onOpen: WhatsNewPanelProps['onOpen'] }) {
  const { name, text, help } = KIND_META[kind]
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] pb-4 @lg:grid-cols-[5.5rem_minmax(0,1fr)]">
      <h3 title={help} className={cn('py-2 text-sm leading-6 font-medium', text)}>{name}</h3>
      <ul>
        {changes.map((change) => <Item key={change.entryId} change={change} onOpen={onOpen} />)}
      </ul>
    </div>
  )
}

function Item({ change, onOpen }: { change: Change; onOpen: WhatsNewPanelProps['onOpen'] }) {
  const { text, details } = change
  const title = <span className="min-w-0 flex-1 text-base leading-6 font-normal wrap-break-word">{text}</span>
  const source = (
    <button
      type="button"
      title={`${change.sessionTitle}, ${fullDate(change.ts)}`}
      onClick={() => onOpen(change.sessionId, change.entryId)}
      className="rounded-sm text-sm text-muted-foreground underline-offset-4 outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring"
    >
      Open the request
    </button>
  )
  if (!details.length) {
    return (
      <li className="flex items-baseline gap-4 py-2">
        {title}
        <span className="shrink-0">{source}</span>
      </li>
    )
  }
  return (
    <li>
      <Collapsible>
        <CollapsibleTrigger className="group -mx-2 flex w-[calc(100%+1rem)] items-start gap-3 rounded-lg px-2 py-2 text-left outline-none transition-colors duration-100 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
          {title}
          <ChevronDownIcon className="mt-1 size-4 shrink-0 text-subtle transition-transform duration-150 group-data-panel-open:rotate-180 motion-reduce:transition-none" />
        </CollapsibleTrigger>
        <CollapsibleContent>
          <ul className="flex max-w-prose flex-col gap-2 pt-0.5 pr-7 pb-2 text-sm leading-5 text-muted-foreground">
            {details.map((detail) => (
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
