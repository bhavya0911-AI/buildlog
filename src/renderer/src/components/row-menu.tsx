import type { ReactNode } from 'react'
import { ArrowDownIcon, ArrowUpIcon, ClockArrowDownIcon, MoreHorizontalIcon, PencilIcon, Trash2Icon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'

interface RowMenuProps {
  name: string
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Missing when the row is already at that end. */
  onUp?: () => void
  onDown?: () => void
  onLatest?: () => void
  onRename?: () => void
  deleteLabel: ReactNode
  onDelete: () => void
}

/** Shown on the row under the pointer, and by right-clicking the row. */
export function RowMenu({ name, open, onOpenChange, onUp, onDown, onLatest, onRename, deleteLabel, onDelete }: RowMenuProps) {
  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger render={<Button variant="ghost" size="icon-xs" aria-label={`More for ${name}`} className="absolute top-0.5 right-0.5 text-subtle opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100 data-popup-open:opacity-100" />}>
        <MoreHorizontalIcon />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-52">
        <DropdownMenuGroup>
          {onRename && <DropdownMenuItem onClick={onRename}><PencilIcon />Rename</DropdownMenuItem>}
          <DropdownMenuItem disabled={!onUp} onClick={onUp}><ArrowUpIcon />Move up</DropdownMenuItem>
          <DropdownMenuItem disabled={!onDown} onClick={onDown}><ArrowDownIcon />Move down</DropdownMenuItem>
          {onLatest && <DropdownMenuItem onClick={onLatest}><ClockArrowDownIcon />Sort sessions by latest</DropdownMenuItem>}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuItem variant="destructive" onClick={onDelete}><Trash2Icon />{deleteLabel}</DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
