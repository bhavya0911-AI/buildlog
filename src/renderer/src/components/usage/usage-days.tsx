import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { count, date, tokenCount } from '@/lib/format'
import { axisStep, perDay, providerDays } from '@/lib/usage'
import { usedTokens, type UsageRow } from '@shared/usage'

export function Days({ rows, days, aggregate = false, provider = (id) => id }: { provider?: (id: string) => string; rows: UsageRow[]; days: number[]; aggregate?: boolean }) {
  const list = perDay(rows, days)
  const series = providerDays(rows, days, provider).map((s, i) => ({
    ...s, color: ['#d97757', '#5285ef', '#10b981'][i] ?? '#a78bfa',
  }))
  const step = axisStep(Math.max(...series.flatMap((s) => s.values)))
  const every = days.length <= 7 ? 1 : Math.ceil(days.length / 5)
  return (
    <div className="mt-5 grid grid-cols-[minmax(0,1fr)_2.75rem]">
      <div className="col-span-2 mb-4 flex flex-wrap gap-4 text-xs text-muted-foreground">
        {series.map((s) => <span key={s.name} className="flex items-center gap-1.5"><span className="size-2 rounded-sm" style={{ background: s.color }} />{s.name}</span>)}
      </div>
      <div className="relative h-36">
        {[0, 1, 2].map((n) => <div key={n} className="absolute inset-x-0 border-t border-border" style={{ bottom: `${n * 50}%` }} />)}
        <div className="absolute inset-0 flex items-end">
          {list.map((d, i) => {
            const labels = series.map((s) => `${s.name} ${tokenCount(s.values[i]!)}`)
            const used = usedTokens(d.tokens)
            return (
              <Tooltip key={d.ts}>
                <TooltipTrigger delay={0} render={<div role="img" tabIndex={used ? 0 : -1} aria-label={`${date(d.ts)}: ${tokenCount(used)} tokens, ${labels.join(', ')}`} className="flex h-full min-w-0 flex-1 items-end justify-center rounded-sm outline-none hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-ring" />}>
                  <span className="flex h-full w-[85%] max-w-16 items-end gap-[3%]">
                    {series.map((s) => <span key={s.name} className="min-w-0 flex-1 rounded-t-sm" style={{ background: s.color, height: s.values[i] ? `${Math.max(1.5, s.values[i]! / step * 50)}%` : 0 }} />)}
                  </span>
                </TooltipTrigger>
                <TooltipContent><span className="flex flex-col"><span className="font-medium">{tokenCount(used)} tokens</span>{labels.map((label) => <span key={label}>{label}</span>)}<span className="opacity-75">{date(d.ts)}{!aggregate && ', ' + count(d.requests, 'request')}</span></span></TooltipContent>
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
