import { useMemo } from 'react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { count, date, tokenCount } from '@/lib/format'
import { axisStep, perDay } from '@/lib/usage'
import { usedTokens, type UsageRow } from '@shared/usage'

export function Days({ rows, days, aggregate = false }: { rows: UsageRow[]; days: number[]; aggregate?: boolean }) {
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
                <TooltipContent><span className="flex flex-col"><span className="font-medium">{tokenCount(used)} tokens</span><span className="opacity-75">{date(d.ts)}{!aggregate && ', ' + count(d.requests, 'request')}</span></span></TooltipContent>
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
