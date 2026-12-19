import { useId, useMemo, useState } from 'react'
import { MoreHorizontalIcon, PencilIcon, SparklesIcon, Trash2Icon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Field, FieldLabel } from '@/components/ui/field'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { Hint, mod } from '@/components/hint'
import { Markdown } from '@/components/markdown'
import { count } from '@/lib/format'
import { cn } from '@/lib/utils'
import { citedIn, withoutCitations, type Section } from '@shared/sections'

/** Unsaved text lives outside React, so switching documents or projects does not lose it. */
const drafts = new Map<string, string>()

interface StorySectionProps {
  draftKey: string
  section: Section
  edited: boolean
  references: boolean
  /** Claude is rewriting this section. */
  rewriting: boolean
  /** Claude is rewriting another one, so this document should hold still. */
  locked: boolean
  canAsk: boolean
  onSave: (text: string) => Promise<boolean>
  onRewrite: (instruction: string) => void
  onStop: () => void
  onSources: (refs: number[]) => void
}

export function StorySection({ draftKey, section, edited, references, rewriting, locked, canAsk, onSave, onRewrite, onStop, onSources }: StorySectionProps) {
  const [editing, setEditing] = useState(drafts.has(draftKey))
  const [asking, setAsking] = useState(false)
  const refs = useMemo(() => citedIn(section.text), [section.text])
  const name = section.heading ? `“${section.heading}”` : 'the introduction'
  const busy = locked || rewriting

  if (editing) return <SectionEditor draftKey={draftKey} text={section.text} label={`Edit ${name}`} onSave={onSave} onClose={() => setEditing(false)} />
  return (
    <section className="group/section relative" aria-busy={rewriting}>
      <div className={cn('transition-opacity duration-150', rewriting && 'opacity-45')}>
        <Markdown size="reading" onRequest={(n) => onSources([n])} className="[&_h2]:mt-0! [&_h2]:pr-36">{references ? section.text : withoutCitations(section.text)}</Markdown>
      </div>
      {rewriting ? (
        <div className="mt-3 flex items-center gap-2.5 text-sm text-muted-foreground" role="status">
          <Spinner />
          <span>Claude is rewriting this section and checking it.</span>
          <Button variant="outline" size="xs" onClick={onStop}>Stop</Button>
        </div>
      ) : (
        <>
          {edited && <span className="absolute top-0.5 right-0 text-xs text-subtle">Edited</span>}
          <div className="absolute -top-0.5 right-0 flex items-center gap-0.5 bg-background pl-2 text-muted-foreground opacity-0 transition-opacity duration-100 group-focus-within/section:opacity-100 group-hover/section:opacity-100 has-aria-expanded:opacity-100 pointer-coarse:opacity-100">
            {refs.length > 0 && <Button variant="ghost" size="xs" onClick={() => onSources(refs)}>{count(refs.length, 'source')}</Button>}
            <Hint label="Edit" side="top">
              <Button variant="ghost" size="icon-xs" aria-label={`Edit ${name}`} disabled={busy} onClick={() => setEditing(true)}><PencilIcon /></Button>
            </Hint>
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="ghost" size="icon-xs" aria-label={`More for ${name}`} disabled={busy} />}><MoreHorizontalIcon /></DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-52">
                <DropdownMenuItem disabled={!canAsk} onClick={() => setAsking(true)}><SparklesIcon />Rewrite with Claude</DropdownMenuItem>
                <DropdownMenuItem variant="destructive" onClick={() => void onSave('')}><Trash2Icon />Remove section</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </>
      )}
      <RewriteDialog open={asking} name={name} onOpenChange={setAsking} onRewrite={onRewrite} />
    </section>
  )
}

interface SectionEditorProps {
  draftKey: string
  text: string
  label: string
  onSave: (text: string) => Promise<boolean>
  onClose: () => void
}

export function SectionEditor({ draftKey, text, label, onSave, onClose }: SectionEditorProps) {
  const [draft, setDraft] = useState(() => drafts.get(draftKey) ?? text)
  const [saving, setSaving] = useState(false)
  const id = useId()
  const change = (next: string) => {
    drafts.set(draftKey, next)
    setDraft(next)
  }
  const close = () => {
    drafts.delete(draftKey)
    onClose()
  }
  const save = async () => {
    if (!draft.trim()) return
    setSaving(true)
    if (await onSave(draft)) close()
    else setSaving(false)
  }
  return (
    <div className="-mx-3 rounded-lg border bg-card p-3">
      <Textarea
        autoFocus
        aria-label={label}
        aria-describedby={id}
        value={draft}
        onChange={(e) => change(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void save()
          // Escape only leaves when there is nothing to lose.
          if (e.key === 'Escape' && draft === text) close()
        }}
        className="max-h-[60vh] min-h-40 resize-none border-0 bg-transparent! p-0 text-base! leading-6 shadow-none focus-visible:ring-0"
      />
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <p id={id} className="min-w-48 flex-1 text-xs text-subtle">Markdown. Start a section with ##. A number like [#12] links to the original request.</p>
        <Button variant="ghost" size="sm" onClick={close}>Cancel</Button>
        <Hint label="Save" keys={`${mod}↵`} side="top"><Button size="sm" disabled={saving || !draft.trim() || draft.trim() === text.trim()} onClick={() => void save()}>Save</Button></Hint>
      </div>
    </div>
  )
}

function RewriteDialog({ open, name, onOpenChange, onRewrite }: { open: boolean; name: string; onOpenChange: (open: boolean) => void; onRewrite: (instruction: string) => void }) {
  const [instruction, setInstruction] = useState('')
  const id = useId()
  const submit = () => {
    onOpenChange(false)
    onRewrite(instruction)
    setInstruction('')
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Rewrite {name}</DialogTitle>
          <DialogDescription>This sends the document, Claude’s notes and the requests behind this section to Anthropic through your own Claude Code account. The other sections stay as they are, and you can undo it.</DialogDescription>
        </DialogHeader>
        <Field>
          <FieldLabel htmlFor={id}>What should change? (optional)</FieldLabel>
          <Textarea id={id} value={instruction} onChange={(e) => setInstruction(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (e.metaKey || e.ctrlKey) && submit()} className="min-h-20" />
        </Field>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={submit}>Rewrite section</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
