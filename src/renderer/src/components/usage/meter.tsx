import { usePlanLimits } from '@/hooks/use-usage'
import { ago, dayKey, duration, percent, time, weekday } from '@/lib/format'
import { cn } from '@/lib/utils'
import type { PlanLimit } from '@shared/usage'

/** From here on it is worth a warning. */
export const HIGH = 0.8

/** How full something is. It turns orange when there is little left. */
export function Meter({ value, high = value >= HIGH, label }: { value: number; high?: boolean; label: string }) {
  return (
    <div role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value * 100)} className={cn('h-1.5 overflow-hidden rounded-full', high ? 'bg-tone-fix/20' : 'bg-primary/15')}>
      {value > 0 && <div className={cn('h-full rounded-full', high ? 'bg-tone-fix' : 'bg-primary')} style={{ width: `${Math.max(1.5, value * 100)}%` }} />}
    </div>
  )
}

function resetText(ts: number): string {
  const left = Math.ceil((ts - Date.now()) / 60_000) * 60_000
  if (left < 12 * 3_600_000) return `Resets in ${duration(left)}, at ${time(ts)}`
  return dayKey(ts) === dayKey(Date.now() + 86_400_000) ? `Resets tomorrow at ${time(ts)}` : `Resets ${weekday(ts)} at ${time(ts)}`
}

function Limit({ limit }: { limit: PlanLimit }) {
  // Claude Code last reported this before the reset, so its number no longer holds.
  const over = limit.resets !== null && limit.resets <= Date.now()
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-3"><span>{limit.name}</span><span className="text-muted-foreground tabular-nums">{over ? 'Has reset' : `${percent(limit.used)} used`}</span></div>
      <Meter value={over ? 0 : limit.used} label={limit.name} />
      {limit.resets !== null && <span className="text-xs text-subtle">{over ? 'Updates when Claude next replies here' : resetText(limit.resets)}</span>}
    </div>
  )
}

export function PlanLimitsSection({ className }: { className?: string }) {
  const limits = usePlanLimits()
  return (
    <section className={cn('flex flex-col gap-3', className)}>
      <div className="flex items-baseline justify-between gap-3"><h2 className="font-medium">Plan limits</h2>{limits && <span className="text-xs text-subtle">Updated {ago(limits.at)}</span>}</div>
      {limits === null && <p className="text-muted-foreground">Shown after Claude replies in a Buildlog chat.</p>}
      {limits?.limits.map((limit) => <Limit key={limit.id} limit={limit} />)}
    </section>
  )
}
