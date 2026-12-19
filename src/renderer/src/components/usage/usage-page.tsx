import { useMemo, useState } from 'react'
import { ChevronDownIcon } from 'lucide-react'
import { AppLogo } from '@/components/app-logo'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { TitleBar, TitleBarRow } from '@/components/title-bar'
import { PlanLimitsSection } from '@/components/usage/meter'
import { useUsage } from '@/hooks/use-usage'
import { count, date, tokenCount } from '@/lib/format'
import { axisStep, lastDays, perDay, perSession } from '@/lib/usage'
import { cn } from '@/lib/utils'
import { sumTokens, usedTokens, type UsageRow } from '@shared/usage'
import { APP_NAMES, type ProjectSummary, type SessionApp } from '@shared/types'

const SPANS = ['7', '30', '90'] as const
const COLUMNS = 'grid grid-cols-[minmax(0,1fr)_5rem] gap-x-4 lg:grid-cols-[minmax(0,1fr)_4.5rem_5rem_5rem_5rem]'

export function UsagePage({ projects, onOpen }: { projects: ProjectSummary[] | null; onOpen: (sessionId: string) => void }) {
  const { rows, error } = useUsage()
  const [span, setSpan] = useState('30')
  const [picked, setPicked] = useState('all')
  const [app, setApp] = useState<SessionApp | 'all'>('all')
  const project = projects?.find((p) => p.id === picked) ?? null
  const sessions = useMemo(() => new Map((projects ?? []).flatMap((p) => p.sessions).map((s) => [s.id, s])), [projects])
  const days = lastDays(Number(span))
  const from = days[0]!
  const apps = useMemo(() => new Set([...sessions.values()].map((s) => s.agent)), [sessions])
  const shown = useMemo(() => (rows ?? []).filter((r) => {
    const session = sessions.get(r.sessionId)
    return r.ts >= from && !!session && (!project || session.projectId === project.id) && (app === 'all' || session.agent === app)
  }), [rows, from, project, app, sessions])
  const total = sumTokens(shown.map((r) => r.tokens))
  const bySession = useMemo(() => perSession(shown), [shown])

  return (
    <div className="flex h-full min-h-0 flex-col">
      <TitleBar title="Usage" />
      <TitleBarRow>
        <div className="flex flex-wrap items-center gap-2">
          <ToggleGroup aria-label="Time" variant="outline" size="sm" spacing={0} value={[span]} onValueChange={(v) => v[0] && setSpan(v[0] as string)}>
            {SPANS.map((n) => <ToggleGroupItem key={n} value={n}>{n} days</ToggleGroupItem>)}
          </ToggleGroup>
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="outline" size="sm" className="max-w-56" />}><span className="truncate">{project?.name ?? 'All projects'}</span><ChevronDownIcon data-icon="inline-end" className="text-subtle" /></DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-56">
              <DropdownMenuRadioGroup value={project?.id ?? 'all'} onValueChange={(v) => setPicked(v as string)}>
                <DropdownMenuRadioItem value="all" closeOnClick>All projects</DropdownMenuRadioItem>
                {projects?.map((p) => <DropdownMenuRadioItem key={p.id} value={p.id} closeOnClick><span className="truncate">{p.name}</span></DropdownMenuRadioItem>)}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
          {apps.size > 1 && (
            <ToggleGroup aria-label="App" variant="outline" size="sm" spacing={0} value={[app]} onValueChange={(v) => v[0] && setApp(v[0] as SessionApp | 'all')}>
              <ToggleGroupItem value="all">All apps</ToggleGroupItem>
              {(Object.keys(APP_NAMES) as SessionApp[]).map((id) => <ToggleGroupItem key={id} value={id} className="gap-1.5"><AppLogo app={id} />{APP_NAMES[id]}</ToggleGroupItem>)}
            </ToggleGroup>
          )}
        </div>
      </TitleBarRow>
      <div className="scroll-area min-h-0 flex-1 border-t">
        <div className="w-full max-w-5xl px-5 pb-16 md:px-8">
          <div className="grid gap-x-12 gap-y-8 pt-6 lg:grid-cols-[minmax(0,1fr)_17rem]">
            <section aria-label="Tokens used" className="min-w-0">
              <h2 className="text-sm text-muted-foreground">Tokens used</h2>
              <p className="mt-0.5 text-2xl font-semibold tabular-nums">{rows ? tokenCount(usedTokens(total)) : <>&nbsp;</>}</p>
              <p className="mt-1 text-sm text-muted-foreground tabular-nums">
                {error ? `The tokens could not be read. ${error}` : !rows ? <>&nbsp;</> : shown.length === 0 ? 'No tokens were used in these days.' : `${tokenCount(total.read)} read, ${tokenCount(total.written)} written. Another ${tokenCount(total.reused)} reused.`}
              </p>
              <Days rows={shown} days={days} />
            </section>
            <div className="text-sm">
              <PlanLimitsSection />
              <p className="mt-4 text-xs text-subtle">These cover everything on your Claude plan, not only Buildlog. They update when Claude replies in a Buildlog chat. Antigravity's limits are not shown, because it does not save them.</p>
            </div>
          </div>
          {bySession.length > 0 && (
            <section aria-label="Sessions" className="pt-8">
              <div className={cn(COLUMNS, 'sticky top-0 z-10 border-b bg-background py-2 text-xs text-subtle')}>
                <span>{count(bySession.length, 'session')}</span>
                <span className="hidden text-right lg:block">Requests</span>
                <span className="hidden text-right lg:block">Read</span>
                <span className="hidden text-right lg:block">Written</span>
                <span className="text-right">Used</span>
              </div>
              <ul className="pt-2">
                {bySession.map(({ sessionId, requests, tokens }) => {
                  const session = sessions.get(sessionId)!
                  return (
                    <li key={sessionId} className="-mx-3">
                      <button type="button" onClick={() => onOpen(sessionId)} className={cn(COLUMNS, 'w-full items-baseline rounded-lg px-3 py-2 text-left text-sm outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset')}>
                        <span className="flex min-w-0 items-baseline gap-2">{session.agent === 'antigravity' && <AppLogo app="antigravity" className="self-center" />}<span className="truncate text-base font-medium">{session.title}</span>{!project && <span className="max-w-[40%] shrink-0 truncate text-muted-foreground">{session.projectName}</span>}</span>
                        <span className="hidden text-right text-muted-foreground tabular-nums lg:block">{requests.toLocaleString()}</span>
                        <span className="hidden text-right text-muted-foreground tabular-nums lg:block">{tokenCount(tokens.read)}</span>
                        <span className="hidden text-right text-muted-foreground tabular-nums lg:block">{tokenCount(tokens.written)}</span>
                        <span className="text-right font-medium tabular-nums">{tokenCount(usedTokens(tokens))}</span>
                      </button>
                    </li>
                  )
                })}
              </ul>
              <p className="pt-4 text-xs text-subtle">Reused tokens are earlier parts of a session that the agent reads again. They cost far less, so they are not in the totals.</p>
            </section>
          )}
        </div>
      </div>
    </div>
  )
}

/** Tokens used on each day. */
function Days({ rows, days }: { rows: UsageRow[]; days: number[] }) {
  const list = useMemo(() => perDay(rows, days), [rows, days[0], days.length])
  const step = axisStep(Math.max(...list.map((d) => usedTokens(d.tokens))))
  const every = days.length <= 7 ? 1 : Math.ceil(days.length / 5)
  return (
    <div className="mt-5 grid grid-cols-[minmax(0,1fr)_2.75rem]">
      <div className="relative h-36">
        {[0, 1, 2].map((n) => <div key={n} className="absolute inset-x-0 border-t border-border" style={{ bottom: `${n * 50}%` }} />)}
        <div className="absolute inset-0 flex items-end">
          {list.map((d) => {
            const used = usedTokens(d.tokens)
            return (
              <Tooltip key={d.ts}>
                <TooltipTrigger delay={0} render={<div role="img" tabIndex={used ? 0 : -1} aria-label={`${date(d.ts)}: ${tokenCount(used)} tokens`} className="flex h-full min-w-0 flex-1 items-end justify-center rounded-sm outline-none hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-ring" />}>
                  {used > 0 && <span className="block w-[70%] max-w-6 rounded-t-[4px] bg-primary" style={{ height: `${Math.max(1.5, (used / step / 2) * 100)}%` }} />}
                </TooltipTrigger>
                <TooltipContent><span className="flex flex-col"><span className="font-medium">{tokenCount(used)} tokens</span><span className="opacity-75">{date(d.ts)}, {count(d.requests, 'request')}</span></span></TooltipContent>
              </Tooltip>
            )
          })}
        </div>
      </div>
      <div aria-hidden className="relative text-right text-xs text-subtle tabular-nums">{[1, 2].map((n) => <span key={n} className="absolute right-0 translate-y-1/2" style={{ bottom: `${n * 50}%` }}>{tokenCount(n * step)}</span>)}</div>
      <div aria-hidden className="flex pt-1.5 text-xs whitespace-nowrap text-subtle">{days.map((ts, i) => <span key={ts} className="flex min-w-0 flex-1 justify-center">{(days.length - 1 - i) % every === 0 && <span>{date(ts)}</span>}</span>)}</div>
    </div>
  )
}
