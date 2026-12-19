import { useState } from 'react'
import { ChevronRightIcon, Trash2Icon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Hint } from '@/components/hint'
import { Markdown } from '@/components/markdown'
import { date, fullDate } from '@/lib/format'
import { cn } from '@/lib/utils'
import { itemDetails, itemTitle, type DoneItem } from '@shared/plan'

interface PlanDoneProps {
  items: DoneItem[]
  onRestore: (id: string) => void
  onDelete: (id: string) => void
}

export function PlanDone({ items, onRestore, onDelete }: PlanDoneProps) {
  const [open, setOpen] = useState(false)
  if (!items.length) return null
  return (
    <Collapsible data-plan-done open={open} onOpenChange={setOpen} className="border-t pt-3">
      <CollapsibleTrigger render={<Button variant="ghost" size="sm" className="-ml-2 text-muted-foreground" />}>
        <ChevronRightIcon data-icon="inline-start" className={cn('transition-transform duration-150 ease-out', open && 'rotate-90')} />
        Done <span className="font-normal tabular-nums">{items.length}</span>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <ul className="pt-1">{items.map((entry) => <DoneRow key={entry.id} entry={entry} onRestore={() => onRestore(entry.id)} onDelete={() => onDelete(entry.id)} />)}</ul>
      </CollapsibleContent>
    </Collapsible>
  )
}

function DoneRow({ entry, onRestore, onDelete }: { entry: DoneItem; onRestore: () => void; onDelete: () => void }) {
  const title = itemTitle(entry.item)
  const details = itemDetails(entry.item)
  return (
    <li className="group/done flex items-start gap-2.5 py-1.5 text-muted-foreground">
      <Hint label="Put back on the page" side="top">
        <span className="flex h-5.5 items-center"><Checkbox checked onCheckedChange={onRestore} aria-label={`Not done: ${title}`} /></span>
      </Hint>
      <div className="min-w-0 flex-1">
        <p className="wrap-break-word">{title}</p>
        {details && <Markdown className="mt-0.5">{details}</Markdown>}
      </div>
      <span className="relative flex h-5.5 min-w-14 shrink-0 items-center justify-end">
        <time dateTime={new Date(entry.at).toISOString()} title={fullDate(entry.at)} className="text-sm tabular-nums group-focus-within/done:opacity-0 group-hover/done:opacity-0">{date(entry.at)}</time>
        <Button variant="ghost" size="icon-xs" aria-label={`Delete: ${title}`} title="Delete" onClick={onDelete} className="absolute right-0 opacity-0 group-focus-within/done:opacity-100 group-hover/done:opacity-100"><Trash2Icon /></Button>
      </span>
    </li>
  )
}
