import { useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { ResizeHandle, usePanelWidth } from '@/components/resize-handle'
import { Spinner } from '@/components/ui/spinner'
import { Counts } from '@/components/session/entry-details'
import { rowMemory, useRows } from '@/hooks/use-rows'
import { LABEL_META } from '@/lib/change-types'
import { count, dayKey, dayLabel, time, tokenCount } from '@/lib/format'
import { cn } from '@/lib/utils'
import { pairTurns, type ChatTurn } from '@shared/chat'
import { usedTokens } from '@shared/usage'
import type { EntrySummary } from '@shared/types'

interface Row {
  id: string
  ts: number
  prompt: string
  summary: string
  entry: EntrySummary | null
  state: 'working' | 'waiting' | null
}

/** The session's timeline in short. A row takes the chat to that request. */
export function SideTimeline({ entries, live, onPick, onTimeline }: { entries: EntrySummary[]; live: ChatTurn[]; onPick: (id: string) => void; onTimeline: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLOListElement>(null)
  const rows = useMemo(() => toRows(entries, live), [entries, live])
  const groups = useMemo(() => [{ key: 'all', ids: rows.map((r) => r.id) }], [rows])
  const [memory] = useState(() => ({ ...rowMemory(), heading: 0 }))
  const { pieces } = useRows({ scroller: box, list, groups, guess: 96, memory })
  const panel = usePanelWidth('chat-timeline', 320, 240, 560)
  // The newest request is at the top, and it is the one you are working on.
  useEffect(() => {
    box.current?.scrollTo({ top: 0 })
  }, [rows.length])
  return (
    <aside aria-label="Timeline of this session" style={{ width: panel.width }} className="relative hidden max-w-[45%] shrink-0 flex-col border-l lg:flex">
      <ResizeHandle label="Resize timeline" panel={panel} side="right" className="absolute inset-y-0 -left-1" />
      <div className="flex h-11 shrink-0 items-center justify-between pr-3 pl-5">
        <h2 className="text-sm font-medium">Timeline</h2>
        <Button variant="ghost" size="xs" className="text-muted-foreground" onClick={onTimeline}>Open full timeline</Button>
      </div>
      <div ref={box} className="scroll-area [overflow-anchor:none] min-h-0 flex-1 px-3 pb-6">
        {rows.length === 0 && <p className="px-2 text-sm text-muted-foreground">Each request you send is added here, with what changed.</p>}
        <ol ref={list}>
          {pieces.flatMap((piece) => ('parts' in piece ? piece.parts : [])).map((part, at) => {
            if ('gap' in part) return <li key={`gap:${at}`} aria-hidden style={{ height: part.gap }} />
            const i = part.row
            const row = rows[i]!
            const meta = row.entry ? LABEL_META[row.entry.label] : null
            const Icon = meta?.icon
            return (
              <li key={row.id} data-placed={row.id}>
                {(i === 0 || dayKey(rows[i - 1]!.ts) !== dayKey(row.ts)) && <h3 className="px-2 pt-3 pb-1 text-xs text-subtle">{dayLabel(row.ts)}</h3>}
                <button type="button" onClick={() => onPick(row.id)} className="grid w-full grid-cols-[1rem_minmax(0,1fr)] gap-x-2.5 rounded-lg px-2 py-2 text-left outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
                  <span className={cn('pt-0.75 [&_svg]:size-3.5', row.state ? 'text-tone-ship' : meta?.text)}>{row.state === 'waiting' ? <span className="mx-1 mt-1 block size-1.5 rounded-full bg-tone-fix" /> : row.state === 'working' ? <Spinner /> : Icon && <Icon aria-hidden />}</span>
                  <span className="min-w-0">
                    <span dir="auto" className="line-clamp-2 text-sm font-medium wrap-break-word">{row.prompt}</span>
                    <span dir="auto" className={cn('mt-0.5 line-clamp-2 text-sm', row.state === 'working' ? 'animate-shimmer w-fit max-w-full' : 'text-muted-foreground')}>{row.state === 'waiting' ? 'Waiting for your answer.' : row.state === 'working' ? 'Agent is working on this.' : row.summary}</span>
                    <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-subtle tabular-nums"><time className="whitespace-nowrap">{time(row.ts)}</time>{row.entry && row.entry.fileCount > 0 && <span className="whitespace-nowrap">{count(row.entry.fileCount, 'file')}</span>}{row.entry && <Counts additions={row.entry.additions} deletions={row.entry.deletions} />}{row.entry?.tokens && <span className="ml-auto whitespace-nowrap">{tokenCount(usedTokens(row.entry.tokens))} tokens</span>}</span>
                  </span>
                </button>
              </li>
            )
          })}
        </ol>
      </div>
    </aside>
  )
}

/** Requests Claude Code has saved, and those sent here that it has not saved yet. */
function toRows(entries: EntrySummary[], live: ChatTurn[]): Row[] {
  const counted = entries.filter((e) => e.counted)
  const pairs = pairTurns(counted, live)
  const used = new Set<string>()
  const state = (t: ChatTurn | undefined) => (t?.status === 'working' || t?.status === 'waiting' ? t.status : null)
  const rows: Row[] = counted.map((e) => {
    const turn = pairs.get(e.id)
    if (turn) used.add(turn.id)
    return { id: turn?.id ?? e.id, ts: e.ts, prompt: e.prompt, summary: e.summary, entry: e, state: state(turn) ?? (e.status === 'working' ? 'working' : null) }
  })
  for (const t of live) if (!used.has(t.id)) rows.push({ id: t.id, ts: t.ts, prompt: t.prompt, summary: '', entry: null, state: state(t) })
  return rows.sort((a, b) => b.ts - a.ts)
}
