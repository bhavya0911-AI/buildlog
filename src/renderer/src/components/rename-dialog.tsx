import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import type { ProjectSummary, SessionSummary } from '@shared/types'

export type RenameTarget = { project: ProjectSummary } | { session: SessionSummary }

const labelOf = (target: RenameTarget) => ('project' in target ? target.project.name : target.session.title)

export function RenameDialog({ target, onClose, onRename }: { target: RenameTarget | null; onClose: () => void; onRename: (target: RenameTarget, name: string) => void }) {
  const [shown, setShown] = useState(target)
  const [value, setValue] = useState('')
  const input = useRef<HTMLInputElement>(null)
  if (target && target !== shown) {
    setShown(target)
    setValue(labelOf(target))
  }
  useEffect(() => {
    if (!target) return
    const id = requestAnimationFrame(() => input.current?.select())
    return () => cancelAnimationFrame(id)
  }, [target])
  const trimmed = value.replace(/\s+/g, ' ').trim()
  const current = shown ? labelOf(shown) : ''
  return (
    <Dialog open={target !== null} onOpenChange={(open) => !open && onClose()}>
      {shown && (
        <DialogContent>
          <form
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault()
              if (!trimmed || trimmed === current) return
              onClose()
              onRename(shown, trimmed)
            }}
          >
            <DialogHeader>
              <DialogTitle>{'project' in shown ? 'Rename project' : 'Rename session'}</DialogTitle>
              <DialogDescription>Changes only how it’s named inside Buildlog.</DialogDescription>
            </DialogHeader>
            <Input
              ref={input}
              autoFocus
              maxLength={120}
              value={value}
              aria-label={'project' in shown ? 'Project name' : 'Session name'}
              onChange={(event) => setValue(event.target.value)}
            />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
              <Button type="submit" disabled={!trimmed || trimmed === current}>Save</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      )}
    </Dialog>
  )
}
