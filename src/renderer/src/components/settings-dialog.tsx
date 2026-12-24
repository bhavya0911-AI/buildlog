import { useEffect, useRef, useState, type ReactNode } from 'react'
import { CheckIcon, FolderPlusIcon, RefreshCwIcon, TriangleAlertIcon, XIcon, MinusIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { FieldLegend, FieldSet } from '@/components/ui/field'
import { Separator } from '@/components/ui/separator'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { Choice, FieldRow } from '@/components/pieces'
import { ThemePicker } from '@/components/theme-picker'
import { useSyncStatus } from '@/hooks/use-data'
import { bytes, count, middleTruncate } from '@/lib/format'
import { isPanelTheme, type ClaudeStatus, type DataInfo, type ProviderStatus, type SessionApp, type Settings } from '@shared/types'

const OTHERS = ['antigravity', 'chatgpt'] as const
type Other = (typeof OTHERS)[number]

interface SettingsDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  settings: Settings | null
  onUpdate: (patch: Partial<Settings>) => void
  onAddRoot: () => void
  claude: ClaudeStatus | null
  onCheckClaude: () => void
}

export function SettingsDialog({ open, onOpenChange, settings, onUpdate, onAddRoot, claude, onCheckClaude }: SettingsDialogProps) {
  const sync = useSyncStatus()
  const popup = useRef<HTMLDivElement>(null)
  const [info, setInfo] = useState<DataInfo | null>(null)
  const [providers, setProviders] = useState<Partial<Record<Other, ProviderStatus | null>>>({})
  const [adding, setAdding] = useState(false)
  const [connecting, setConnecting] = useState<Other | null>(null)
  const learn = (agent: Other, status: ProviderStatus | null) => setProviders((now) => ({ ...now, [agent]: status }))
  const checkProvider = (agent: Other) => {
    learn(agent, null)
    void window.buildlog.providerStatus(agent).then((status) => learn(agent, status))
  }
  const connect = async (agent: Other) => {
    setConnecting(agent)
    try {
      const next = await window.buildlog.connectProvider(agent)
      learn(agent, next)
      if (next.state === 'ready' && !enabled.includes(agent)) {
        onUpdate({ enabledProviders: [...enabled, agent] })
        setAdding(false)
      }
    } catch (e) {
      learn(agent, { agent, state: 'error', message: e instanceof Error ? e.message : 'Sign in failed.' })
    } finally {
      setConnecting(null)
    }
  }
  useEffect(() => {
    if (open) {
      void window.buildlog.getDataInfo().then(setInfo)
      setAdding(false)
      OTHERS.forEach(checkProvider)
    }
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
  const enabled = settings.enabledProviders ?? []
  const toggle = (id: SessionApp) => {
    const active = enabled.includes(id)
    return <Button variant="outline" size="sm" disabled={!!connecting} onClick={() => {
      onUpdate({ enabledProviders: active ? enabled.filter(x => x !== id) : [...enabled, id] })
      setAdding(false)
    }}>{active ? 'Remove' : 'Add'}</Button>
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* Otherwise the first theme gets the focus, and looks chosen. */}
      <DialogContent ref={popup} initialFocus={popup} className="flex max-h-[86vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-xl">
        <DialogHeader className="px-5 pt-5 pb-4">
          <DialogTitle>Settings</DialogTitle>
          <DialogDescription className="sr-only">Appearance, syncing, provider connections and data.</DialogDescription>
        </DialogHeader>
        <Separator />
        {/* The fade at the bottom stands in for a scrollbar, and goes away at the end. */}
        <div className="no-scrollbar min-h-0 flex-1 scroll-fade-b overflow-y-auto overscroll-contain">
          <Group>
            <FieldSet className="gap-2.5">
              <FieldLegend className="mb-0">Appearance</FieldLegend>
              <ThemePicker theme={settings.theme} onChange={(theme) => onUpdate({ theme })} />
            </FieldSet>
            <FieldRow label="Start page" text="Which main view Buildlog opens on.">
              <Choice label="Start page" value={settings.startPage ?? 'plans'} options={[['plans', 'Plans'], ['sessions', 'All sessions']]} onChange={(startPage) => onUpdate({ startPage })} />
            </FieldRow>
            {isPanelTheme(settings.theme) && (
              <FieldRow htmlFor="summary" label="Session summary" text="Shows a session’s numbers above its timeline.">
                <Switch id="summary" checked={settings.summary} onCheckedChange={(summary) => onUpdate({ summary })} />
              </FieldRow>
            )}
          </Group>
          <Separator />
          <Group>
            <FieldRow htmlFor="auto-sync" label="Sync automatically" text={
              !settings.autoSync ? 'Off. Sessions update only when you press Sync.' : sync?.mode === 'watching' ? `Watches for changes as they are written, and checks again every ${sync.pollSeconds} seconds.` : `File watching is not available here, so Buildlog checks every ${sync?.pollSeconds ?? 3} seconds.`
            }>
              <Switch id="auto-sync" checked={settings.autoSync} onCheckedChange={(autoSync) => onUpdate({ autoSync })} />
            </FieldRow>
            <FieldSet className="gap-2">
              <div className="flex items-center justify-between">
                <FieldLegend className="mb-0">Data folders</FieldLegend>
                <Button variant="ghost" size="xs" onClick={onAddRoot}><FolderPlusIcon data-icon="inline-start" />Add folder</Button>
              </div>
              <ul className="rounded-lg border">
                {sync?.roots.filter(root => root.source === 'Added by you' || (root.exists && (root.source === 'T3 Code' || enabled.includes(root.source.startsWith('Antigravity') ? 'antigravity' : 'claude')))).map((root) => {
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
              {sync?.roots.some((root) => root.exists && root.source === 'T3 Code') && <p className="text-xs text-muted-foreground">Continue imported T3 Code conversations in T3 Code.</p>}
              {!!sync?.errors.length && <ul className="scroll-area flex max-h-32 flex-col gap-1 text-sm wrap-break-word text-destructive">{sync.errors.map((error, i) => <li key={i}>{error}</li>)}</ul>}
            </FieldSet>
          </Group>
          <Separator />
          <Group>
            <div className="flex items-center justify-between"><h3 className="font-medium">Providers</h3>
              {enabled.length < 3 && <Button size="sm" variant="outline" onClick={() => setAdding(!adding)}>{adding ? 'Done' : 'Add provider'}</Button>}
            </div>
            <p className="text-xs text-muted-foreground">Removing a provider hides its sessions and usage without deleting data or signing out.</p>
            {(adding || enabled.includes('claude')) && (
              <FieldRow label="Claude Code" text={`${!claude ? 'Checking the connection.' : claude.state === 'ready' ? `Connected. Version ${claude.version}${claude.account ? `, ${claude.account}` : ''}.` : claude.message} Used when you chat, generate documentation or ask a question.`}>
                <CheckAgain checking={!claude} onClick={onCheckClaude} />
                {toggle('claude')}
              </FieldRow>
            )}
            {OTHERS.filter((id) => adding || enabled.includes(id)).map((agent) => {
              const status = providers[agent]
              const busy = connecting === agent
              return (
                <FieldRow key={agent} label={agent === 'antigravity' ? 'Antigravity' : 'ChatGPT (Codex)'} text={!status ? 'Checking the connection.' : status.state === 'ready' ? 'Connected and ready for chat and limit checks.' : status.message}>
                  <div className="flex shrink-0 items-center gap-2">
                    {status?.state === 'signed-out' && (
                      <Button size="sm" disabled={busy} onClick={() => void connect(agent)}>
                        {busy && <Spinner data-icon="inline-start" />}
                        {busy ? 'Signing in…' : 'Sign in'}
                      </Button>
                    )}
                    <CheckAgain checking={!status} disabled={busy} onClick={() => checkProvider(agent)} />
                    {toggle(agent)}
                  </div>
                </FieldRow>
              )
            })}
          </Group>
          <Separator />
          <Group>
            <FieldRow label="Your data" text={<>
              {info && `${count(info.sessionCount, 'session')} and ${count(info.entryCount, 'request')} in a ${bytes(info.databaseBytes)} database on this computer. `}
              Keys and passwords are removed on import where Buildlog recognises them. Nothing is uploaded, and your transcripts and projects are only ever read.
            </>}>
              <Button variant="outline" size="sm" onClick={() => void window.buildlog.revealData()}>Show file</Button>
            </FieldRow>
            {info && <p className="truncate font-mono text-xs text-subtle select-text" title={info.databasePath}>{info.databasePath}</p>}
            {!!info?.deletedCount && (
              <FieldRow label="Deleted sessions" text={`${count(info.deletedCount, 'session')} you deleted ${info.deletedCount === 1 ? 'is' : 'are'} left out when syncing. Bring back reads all of them again, if the source still has them. Plans, stories, documentation and answers stay gone.`}>
                <Button variant="outline" size="sm" onClick={() => void restore()} disabled={restoring}>{restoring && <Spinner data-icon="inline-start" />}Bring back</Button>
              </FieldRow>
            )}
          </Group>
        </div>
      </DialogContent>
    </Dialog>
  )
}

const CheckAgain = ({ checking, disabled, onClick }: { checking: boolean; disabled?: boolean; onClick: () => void }) =>
  <Button variant="outline" size="sm" onClick={onClick} disabled={checking || disabled}>{checking ? <Spinner data-icon="inline-start" /> : <RefreshCwIcon data-icon="inline-start" />}Check again</Button>

const Group = ({ children }: { children: ReactNode }) => <div className="flex flex-col gap-4 px-5 py-4">{children}</div>
