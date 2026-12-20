import { useEffect, useState, type ReactNode } from 'react'
import { CheckIcon, FolderPlusIcon, RefreshCwIcon, TriangleAlertIcon, XIcon, MinusIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldContent, FieldDescription, FieldLabel, FieldLegend, FieldSet } from '@/components/ui/field'
import { Separator } from '@/components/ui/separator'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { ThemePicker } from '@/components/theme-picker'
import { bytes, count, middleTruncate } from '@/lib/format'
import { isPanelTheme, type ClaudeStatus, type DataInfo, type Settings, type SyncStatus } from '@shared/types'

interface SettingsDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  settings: Settings | null
  onUpdate: (patch: Partial<Settings>) => void
  onAddRoot: () => void
  sync: SyncStatus | null
  claude: ClaudeStatus | null
  onCheckClaude: () => void
}

export function SettingsDialog({ open, onOpenChange, settings, onUpdate, onAddRoot, sync, claude, onCheckClaude }: SettingsDialogProps) {
  const [info, setInfo] = useState<DataInfo | null>(null)
  useEffect(() => {
    if (open) void window.buildlog.getDataInfo().then(setInfo)
  }, [open])
  const [restoring, setRestoring] = useState(false)
  const restore = async () => {
    setRestoring(true)
    try {
      await window.buildlog.restoreDeleted()
      setInfo(await window.buildlog.getDataInfo())
    } finally {
      setRestoring(false)
    }
  }
  if (!settings) return null
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[86vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-xl">
        <DialogHeader className="px-5 pt-5 pb-4">
          <DialogTitle>Settings</DialogTitle>
          <DialogDescription className="sr-only">Appearance, syncing, Claude connection and data.</DialogDescription>
        </DialogHeader>
        <Separator />
        {/* The fade at the bottom stands in for a scrollbar, and goes away at the end. */}
        <div className="no-scrollbar min-h-0 flex-1 scroll-fade-b overflow-y-auto overscroll-contain">
          <Group>
            <FieldSet className="gap-2.5">
              <FieldLegend variant="label" className="mb-0">Appearance</FieldLegend>
              <ThemePicker theme={settings.theme} onChange={(theme) => onUpdate({ theme })} />
            </FieldSet>
            {isPanelTheme(settings.theme) && (
              <Field orientation="horizontal">
                <FieldContent>
                  <FieldLabel htmlFor="summary">Session summary</FieldLabel>
                  <FieldDescription>Shows a session’s numbers above its timeline.</FieldDescription>
                </FieldContent>
                <Switch id="summary" checked={settings.summary} onCheckedChange={(summary) => onUpdate({ summary })} />
              </Field>
            )}
          </Group>
          <Separator />
          <Group>
            <Field orientation="horizontal">
              <FieldContent>
                <FieldLabel htmlFor="auto-sync">Sync automatically</FieldLabel>
                <FieldDescription>
                  {!settings.autoSync ? 'Off. Sessions update only when you press Sync.' : sync?.mode === 'watching' ? `Watches for changes as they are written, and checks again every ${sync.pollSeconds} seconds.` : `File watching is not available here, so Buildlog checks every ${sync?.pollSeconds ?? 3} seconds.`}
                </FieldDescription>
              </FieldContent>
              <Switch id="auto-sync" checked={settings.autoSync} onCheckedChange={(autoSync) => onUpdate({ autoSync })} />
            </Field>
            <FieldSet className="gap-2">
              <div className="flex items-center justify-between">
                <FieldLegend variant="label" className="mb-0">Data folders</FieldLegend>
                <Button variant="ghost" size="xs" onClick={onAddRoot}><FolderPlusIcon data-icon="inline-start" />Add folder</Button>
              </div>
              <ul className="rounded-lg border">
                {sync?.roots.map((root) => {
                  const mine = settings.extraRoots.find((r) => r === root.path || r === `${root.path}/projects`)
                  return (
                    <li key={root.path} className="flex items-center gap-2 border-b px-2.5 py-2 last:border-b-0">
                      {root.exists ? <CheckIcon className="size-3.5 shrink-0 text-tone-ship" aria-label="Found" /> : root.source.startsWith('Antigravity') ? <MinusIcon className="size-3.5 shrink-0 text-subtle" aria-label="Not found" /> : <TriangleAlertIcon className="size-3.5 shrink-0 text-tone-fix" aria-label="Not found" />}
                      <span className="min-w-0 flex-1 truncate font-mono text-xs" title={root.path}>{middleTruncate(root.path, 52)}</span>
                      <span className="shrink-0 text-xs text-subtle">{root.exists ? root.source : root.source.startsWith('Antigravity') ? `${root.source}, not used yet` : 'Not found'}</span>
                      {mine && <Button variant="ghost" size="icon-xs" aria-label={`Remove ${root.path}`} onClick={() => onUpdate({ extraRoots: settings.extraRoots.filter((r) => r !== mine) })}><XIcon /></Button>}
                    </li>
                  )
                })}
              </ul>
              {sync?.roots.some((root) => root.source === 'T3 Code') && <p className="text-xs text-muted-foreground">T3 Code syncs Antigravity and ChatGPT (Codex) conversations. Continue them in T3 Code.</p>}
              {!!sync?.errors.length && <p className="text-sm text-destructive">{sync.errors[0]}</p>}
            </FieldSet>
          </Group>
          <Separator />
          <Group>
            <Field orientation="horizontal">
              <FieldContent>
                <FieldLabel>Claude Code</FieldLabel>
                <FieldDescription>
                  {!claude ? 'Checking the connection.' : claude.state === 'ready' ? `Connected. Version ${claude.version}${claude.account ? `, ${claude.account}` : ''}.` : claude.message} Used when you chat, generate documentation or ask a question.
                </FieldDescription>
              </FieldContent>
              <Button variant="outline" size="sm" onClick={onCheckClaude} disabled={!claude}>{claude ? <RefreshCwIcon data-icon="inline-start" /> : <Spinner data-icon="inline-start" />}Check again</Button>
            </Field>
          </Group>
          <Separator />
          <Group>
            <Field orientation="horizontal">
              <FieldContent>
                <FieldLabel>Your data</FieldLabel>
                <FieldDescription>
                  {info && `${count(info.sessionCount, 'session')} and ${count(info.entryCount, 'request')} in a ${bytes(info.databaseBytes)} database on this computer. `}
                  Keys and passwords are removed on import where Buildlog recognises them. Nothing is uploaded, and your transcripts and projects are only ever read.
                </FieldDescription>
              </FieldContent>
              <Button variant="outline" size="sm" onClick={() => void window.buildlog.revealData()}>Show file</Button>
            </Field>
            {info && <p className="truncate font-mono text-xs text-subtle select-text" title={info.databasePath}>{info.databasePath}</p>}
            {!!info?.deletedCount && (
              <Field orientation="horizontal">
                <FieldContent>
                  <FieldLabel>Deleted sessions</FieldLabel>
                  <FieldDescription>{count(info.deletedCount, 'session')} you deleted {info.deletedCount === 1 ? 'is' : 'are'} left out when syncing. Bring back reads all of them again, as far as Claude Code still has them. Plans, stories, documentation and answers stay gone.</FieldDescription>
                </FieldContent>
                <Button variant="outline" size="sm" onClick={() => void restore()} disabled={restoring}>{restoring && <Spinner data-icon="inline-start" />}Bring back</Button>
              </Field>
            )}
          </Group>
        </div>
      </DialogContent>
    </Dialog>
  )
}

const Group = ({ children }: { children: ReactNode }) => <div className="flex flex-col gap-4 px-5 py-4">{children}</div>
