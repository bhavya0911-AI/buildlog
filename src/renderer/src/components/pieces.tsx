import type { ReactNode, Ref } from 'react'
import { ListFilterIcon, SearchIcon, TriangleAlertIcon, XIcon, type LucideIcon } from 'lucide-react'
import { Alert, AlertAction, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Field, FieldContent, FieldDescription, FieldLabel } from '@/components/ui/field'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '@/components/ui/input-group'
import { Skeleton } from '@/components/ui/skeleton'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import type { LabelMeta } from '@/lib/change-types'
import { count, whole } from '@/lib/format'
import { cn } from '@/lib/utils'

/** What a page says when it has nothing to show. The children are its buttons. */
export function Blank({ icon: Icon, title, text, className = 'min-h-80', buttons, children }: { icon?: LucideIcon; title: string; text: ReactNode; className?: string; buttons?: string; children?: ReactNode }) {
  return (
    <Empty className={className}>
      <EmptyHeader>
        {Icon && <EmptyMedia><Icon /></EmptyMedia>}
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{text}</EmptyDescription>
      </EmptyHeader>
      {children && <EmptyContent className={buttons}>{children}</EmptyContent>}
    </Empty>
  )
}

export const Message = (props: { title: string; text: string }) => <Blank className="min-h-[60vh]" {...props} />

export const NoMatches = ({ title, text, onClear }: { title: string; text: string; onClear: () => void }) =>
  <Blank icon={ListFilterIcon} title={title} text={text}><Button variant="outline" size="sm" onClick={onClear}>Clear filters</Button></Blank>

/** Says how much a filter left. */
export function Showing({ shown, all, one, many, onClear }: { shown: number; all: number; one: string; many?: string; onClear: () => void }) {
  return (
    <p className="flex items-center gap-2 pt-3 text-sm text-muted-foreground">
      Showing {whole(shown)} of {count(all, one, many)}
      <Button variant="link" size="xs" className="px-0 text-link" onClick={onClear}>Clear filters</Button>
    </p>
  )
}

export const Loading = ({ label, className }: { label: string; className?: string }) => (
  <div className={cn('flex w-full max-w-3xl flex-1 flex-col gap-4 border-t px-5 pt-16 md:px-8', className)} aria-busy="true" aria-label={label}>
    {['w-1/2', 'w-2/3', 'w-2/5'].map((width) => <Skeleton key={width} className={`h-5 ${width}`} />)}
  </div>
)

/** Something that went wrong, with a way on. */
export function Trouble({ title, text, action, onAction, className }: { title: string; text: ReactNode; action?: string; onAction?: () => void; className?: string }) {
  return (
    <Alert variant="destructive" className={className}>
      <TriangleAlertIcon />
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>{text}</AlertDescription>
      {action && <AlertAction><Button variant="outline" size="xs" onClick={onAction}>{action}</Button></AlertAction>}
    </Alert>
  )
}

interface SearchFieldProps {
  value: string
  onChange: (value: string) => void
  label: string
  placeholder?: string
  /** What the cross says. */
  clear?: string
  className: string
  inputRef?: Ref<HTMLInputElement>
  /** Leaves the field on Escape, instead of only emptying it. */
  leave?: boolean
  onEnter?: (back: boolean) => void
  /** Shown before the cross. */
  children?: ReactNode
}

export function SearchField({ value, onChange, label, placeholder = label, clear = 'Clear search', className, inputRef, leave, onEnter, children }: SearchFieldProps) {
  return (
    <InputGroup className={cn('h-7', className)}>
      <InputGroupAddon><SearchIcon /></InputGroupAddon>
      <InputGroupInput
        ref={inputRef}
        value={value}
        aria-label={label}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && onEnter) {
            e.preventDefault()
            onEnter(e.shiftKey)
          } else if (e.key === 'Escape') {
            onChange('')
            if (leave) e.currentTarget.blur()
          }
        }}
      />
      {value && <InputGroupAddon align="inline-end" className={onEnter && 'gap-0.5'}>{children}<InputGroupButton size="icon-xs" aria-label={clear} onClick={() => onChange('')}><XIcon /></InputGroupButton></InputGroupAddon>}
    </InputGroup>
  )
}

/** One of a few, side by side. */
export function Choice<T extends string>({ label, value, options, onChange, item }: { label: string; value: T; options: (readonly [T, ReactNode])[]; onChange: (value: T) => void; item?: string }) {
  return (
    <ToggleGroup aria-label={label} variant="outline" size="sm" spacing={0} value={[value]} onValueChange={(v) => v[0] && onChange(v[0] as T)}>
      {options.map(([id, name]) => <ToggleGroupItem key={id} value={id} className={item}>{name}</ToggleGroupItem>)}
    </ToggleGroup>
  )
}

export const CHIP = 'gap-1.5 px-2 text-xs font-normal text-muted-foreground aria-pressed:font-medium aria-pressed:text-foreground'

interface KindChipsProps<K extends string> {
  label: string
  kinds: readonly K[]
  meta: Record<K, LabelMeta>
  counts: Map<K, number>
  value: K[]
  onChange: (value: K[]) => void
  /** Puts a hint around a chip. Without it the help is its title. */
  hint?: (chip: React.ReactElement, help: string, key: string) => ReactNode
}

/** The kinds of change in a list, to show only some of them. */
export function KindChips<K extends string>({ label, kinds, meta, counts, value, onChange, hint }: KindChipsProps<K>) {
  return (
    <div className="no-scrollbar min-w-0 flex-1 scroll-fade-e scroll-fade-e-8 overflow-x-auto">
      <ToggleGroup multiple size="sm" spacing={1} value={value} onValueChange={(next) => onChange(next as K[])} aria-label={label}>
        {kinds.filter((kind) => counts.has(kind)).map((kind) => {
          const { icon: Icon, name, help, text } = meta[kind]
          const chip = (
            <ToggleGroupItem key={kind} value={kind} title={hint ? undefined : help} className={CHIP}>
              <Icon data-icon="inline-start" className={value.includes(kind) ? text : undefined} />
              {name}
              <span className="text-subtle tabular-nums">{counts.get(kind)}</span>
            </ToggleGroupItem>
          )
          return hint ? hint(chip, help, kind) : chip
        })}
      </ToggleGroup>
    </div>
  )
}

/** A line of a form: what it is on the left, its control on the right. */
export const FieldRow = ({ label, text, htmlFor, children }: { label: string; text: ReactNode; htmlFor?: string; children: ReactNode }) => (
  <Field orientation="horizontal">
    <FieldContent>
      <FieldLabel htmlFor={htmlFor}>{label}</FieldLabel>
      <FieldDescription>{text}</FieldDescription>
    </FieldContent>
    {children}
  </Field>
)

interface ConfirmProps {
  open: boolean
  title: string
  text: ReactNode
  action: string
  destructive?: boolean
  className?: string
  onClose: () => void
  onConfirm: () => void
}

export function Confirm({ open, title, text, action, destructive, className, onClose, onConfirm }: ConfirmProps) {
  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle className={className}>{title}</AlertDialogTitle>
          <AlertDialogDescription className={className}>{text}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction variant={destructive ? 'destructive' : 'default'} onClick={() => { onClose(); onConfirm() }}>{action}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
