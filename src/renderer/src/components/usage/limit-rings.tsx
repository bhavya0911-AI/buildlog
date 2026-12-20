import { Hint } from '@/components/hint'
import { HIGH, resetText } from '@/components/usage/meter'
import { useProviderLimits } from '@/hooks/use-usage'
import { ago, percent } from '@/lib/format'
import { cn } from '@/lib/utils'
import type { AgentId } from '@shared/chat'
import type { PlanLimits } from '@shared/usage'

/** The colours of their marks. The green is lighter or darker than the mark's, so it stays apart from the orange for colour-blind eyes. */
const PROVIDERS: { id: AgentId; name: string; color: string }[] = [
  { id: 'claude', name: 'Claude', color: 'text-[#d97757]' },
  { id: 'chatgpt', name: 'Codex', color: 'text-emerald-700 dark:text-emerald-400' },
  { id: 'antigravity', name: 'Antigravity', color: 'text-[#4285f4]' },
]

const SIZE = 48
const MIDDLE = SIZE / 2

function Ring({ r, used }: { r: number; used: number | null }) {
  const round = 2 * Math.PI * r
  return (
    <>
      <circle cx={MIDDLE} cy={MIDDLE} r={r} stroke="currentColor" className="opacity-20" />
      {used !== null && used > 0 && <circle cx={MIDDLE} cy={MIDDLE} r={r} stroke="currentColor" strokeLinecap="round" strokeDasharray={`${Math.max(0.01, used) * round} ${round}`} />}
    </>
  )
}

/** What is used of one window. After its reset the last number no longer holds, so it starts again from nothing. */
function windowOf(limits: PlanLimits | undefined, id: string) {
  const limit = limits?.limits.find((l) => l.id === id)
  if (!limit) return { used: null, text: '–', reset: 'Not known' }
  const over = limit.resets !== null && limit.resets <= Date.now()
  const used = over ? 0 : limit.used
  return { used, text: percent(used), reset: over ? 'Has reset' : limit.resets === null ? null : resetText(limit.resets) }
}

/**
 * How much of each plan is used: the outer ring and the number under it are the week,
 * the inner ring and the number inside it are the last 5 hours.
 */
export function LimitRings({ onOpen }: { onOpen: () => void }) {
  const all = useProviderLimits()
  return (
    <div role="group" aria-label="Plan limits used" className="grid grid-cols-3 px-2 pb-1">
      {PROVIDERS.map(({ id, name, color }) => {
        const limits = all[id]
        const hours = windowOf(limits, 'five_hour')
        const week = windowOf(limits, 'seven_day')
        const ink = (used: number | null) => used !== null && used >= HIGH ? 'font-semibold text-foreground' : 'font-medium text-muted-foreground'
        return (
          <Hint
            key={id}
            label={
              <span className="grid grid-cols-[auto_auto_1fr] gap-x-2 gap-y-0.5 tabular-nums">
                <strong className="col-span-3">{name}</strong>
                {limits ? (
                  <>
                    <span>5 hours</span><span>{hours.text}</span><span>{hours.reset}</span>
                    <span>Week</span><span>{week.text}</span><span>{week.reset}</span>
                    <span className="col-span-3 opacity-70">Updated {ago(limits.at)}</span>
                  </>
                ) : <span className="col-span-3">No limits yet. Check that its command line tool is signed in.</span>}
              </span>
            }
          >
            <button
              type="button"
              onClick={onOpen}
              aria-label={`${name}: ${hours.used === null ? '5-hour limit not known' : `${hours.text} of the 5-hour limit used`}, ${week.used === null ? 'weekly limit not known' : `${week.text} of the weekly limit used`}. Open usage`}
              className="flex flex-col items-center gap-0.5 rounded-md py-1.5 tabular-nums outline-none hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-sidebar-ring"
            >
              <span className="relative grid size-12 place-items-center">
                <svg viewBox={`0 0 ${SIZE} ${SIZE}`} className={cn('absolute inset-0 -rotate-90', color)} fill="none" strokeWidth={3} aria-hidden>
                  <Ring r={22} used={week.used} />
                  <Ring r={17} used={hours.used} />
                </svg>
                <span className={cn('text-[11px] leading-none', ink(hours.used))}>{hours.text.replace('%', '')}</span>
              </span>
              <span className={cn('text-[11px] leading-4', ink(week.used))}>{week.text}<span className="font-normal text-subtle"> wk</span></span>
            </button>
          </Hint>
        )
      })}
    </div>
  )
}
