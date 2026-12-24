import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { baseTheme, type ClaudeStatus, type EntryDetail, type ProjectSummary, type Settings, type SyncStatus } from '@shared/types'
import { errorText } from '@/lib/notify'
import { whileVisible } from '@/lib/visible'
import { useLive } from './use-live'

const api = window.buildlog

/** Re-renders on an interval so "5 min ago" and the live marker stay true. */
export function useTick(ms: number): void {
  const [, tick] = useState(0)
  useEffect(() => whileVisible(() => tick((n) => n + 1), ms), [ms])
}

/** Keeps the rows that did not change, so only the others are drawn again. The same list when nothing did. */
function reuse<T extends { id: string }>(before: T[] | undefined, next: T[]): T[] {
  if (!before) return next
  const known = new Map(before.map((row) => [row.id, row]))
  const list = next.map((row) => {
    const old = known.get(row.id)
    return old && JSON.stringify(old) === JSON.stringify(row) ? old : row
  })
  return list.length === before.length && list.every((row, i) => row === before[i]) ? before : list
}

const EVERY = 20_000

export function useProjects() {
  const { data, error, reload, change } = useLive('projects', api.listProjects, { soon: true, every: EVERY, merge: reuse })
  /** Shows a change at once, then saves it. */
  const edit = async (now: (list: ProjectSummary[]) => ProjectSummary[], save: () => Promise<unknown>) => {
    change((list) => list && now(list))
    try {
      await save()
    } finally {
      change((list) => list)
      reload()
    }
  }
  /** `project` is null for the list of projects itself. */
  const arrange = (project: string | null, ids: string[]) => {
    const place = new Map(ids.map((id, i) => [id, i]))
    const sort = <T extends { id: string }>(list: T[]) => (ids.length ? [...list].sort((a, b) => (place.get(a.id) ?? -1) - (place.get(b.id) ?? -1)) : list)
    return edit((list) => (project === null ? sort(list) : list.map((p) => (p.id === project ? { ...p, sessions: sort(p.sessions) } : p))), () => api.arrange(project, ids))
  }
  const rename = (kind: 'project' | 'session', id: string, name: string) =>
    kind === 'project'
      ? edit((list) => list.map((p) => (p.id === id ? { ...p, name, sessions: p.sessions.map((s) => ({ ...s, projectName: name })) } : p)), () => api.renameProject(id, name))
      : edit((list) => list.map((p) => ({ ...p, sessions: p.sessions.map((s) => (s.id === id ? { ...s, title: name, titleSource: 'custom' as const } : s)) })), () => api.renameSession(id, name))
  return { projects: data ?? null, error, arrange, rename }
}

export function usePlans() {
  // Session token updates do not change project plans or names.
  const { data, error, reload, change } = useLive('plans', api.getPlans, { mine: (ids) => !ids.length, wait: 0 })
  const now = useRef(data)
  now.current = data
  useEffect(() => api.onPlanChanged(({ projectId, removed, doc, updatedAt }) => {
    if (removed && now.current) change((plans) => plans?.filter((p) => p.projectId !== projectId))
    else if (!doc || !now.current?.some((p) => p.projectId === projectId)) reload()
    else change((plans) => plans?.map((p) => (p.projectId === projectId ? { ...p, doc, updatedAt: updatedAt ?? p.updatedAt } : p)))
  }), [])
  return { plans: data ?? null, error }
}

export function useEntries(sessionId: string) {
  const { data, error } = useLive(sessionId, () => api.listEntries(sessionId), { mine: (ids) => ids.includes(sessionId), wait: 250, every: EVERY, merge: reuse })
  return { entries: data ?? null, error }
}

/** Something about a project, read again as its sessions change. Its newest one may not be in the list yet, and then the list changes next. */
export function useProjectData<T>(project: ProjectSummary, fetchData: (id: string) => Promise<T>, again?: unknown) {
  const mine = (ids: string[]) => !ids.length || project.sessions.some((s) => ids.includes(s.id))
  return useLive(project.id, () => fetchData(project.id), { mine, every: EVERY, again: `${project.sessions.length}:${again}` })
}

const MOST_COMMITS = 600
/** Keyed by project on the page, so it never has to switch from one to another. */
export function useWhatsNew(project: ProjectSummary) {
  const [limit, setLimit] = useState(120)
  const [syncing, setSyncing] = useState(false)
  const [syncError, setSyncError] = useState<string | null>(null)
  const { data, error, change } = useProjectData(project, (id) => api.getWhatsNew(id, limit).finally(() => setSyncError(null)), limit)
  const sync = async () => {
    setSyncing(true)
    try {
      const next = await api.syncWhatsNew(project.id, limit)
      change(() => next)
      setSyncError(null)
    } catch (e) {
      setSyncError(errorText(e))
    } finally {
      setSyncing(false)
    }
  }
  return { news: data, error: syncError ?? error, syncing, sync, atMost: limit >= MOST_COMMITS ? MOST_COMMITS : null, loadMore: () => setLimit((n) => Math.min(MOST_COMMITS, n + 120)) }
}

/** Details load when a request is opened, and again when the request itself changes. */
export function useEntryDetail(sessionId: string, entryId: string, revision: string): EntryDetail | null | 'error' {
  const [detail, setDetail] = useState<EntryDetail | null | 'error'>(null)
  useEffect(() => {
    let stopped = false
    api.getEntry(sessionId, entryId).then(
      (next) => !stopped && setDetail(next ?? 'error'),
      () => !stopped && setDetail('error'),
    )
    return () => {
      stopped = true
    }
  }, [sessionId, entryId, revision])
  return detail
}

let syncStatus: SyncStatus | null = null
const watching = new Set<() => void>()
const setSyncStatus = (status: SyncStatus) => {
  syncStatus = status
  for (const draw of watching) draw()
}
api.onSyncStatus(setSyncStatus)
void api.getSyncStatus().then((status) => syncStatus ?? setSyncStatus(status))
/** Changes twice with every sync, so it is asked for right where it is shown. */
export const useSyncStatus = () => useSyncExternalStore((draw) => (watching.add(draw), () => void watching.delete(draw)), () => syncStatus)

export function useSettings() {
  const [settings, setSettings] = useState<Settings | null>(null)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(() => {
    setError(null)
    api.getSettings().then(setSettings, (e: Error) => setError(e.message))
  }, [])
  useEffect(load, [load])
  const update = useCallback(async (patch: Partial<Settings>) => setSettings(await api.updateSettings(patch)), [])
  const addRoot = useCallback(async () => {
    const next = await api.addRoot()
    if (next) setSettings(next)
  }, [])
  /** Settings saved elsewhere, such as the chat's mode and model. */
  const remember = useCallback((patch: Partial<Settings>) => setSettings((s) => s && { ...s, ...patch }), [])
  return { settings, error, retry: load, update, addRoot, remember }
}

export function useTheme(theme: Settings['theme'] | undefined): void {
  useEffect(() => {
    if (!theme) return
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const base = baseTheme(theme)
    document.documentElement.dataset.theme = theme
    const apply = () => document.documentElement.classList.toggle('dark', base === 'dark' || (base === 'system' && media.matches))
    apply()
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [theme])
}

export function useClaude() {
  const [status, setStatus] = useState<ClaudeStatus | null>(null)
  const check = useCallback(async (refresh = false) => {
    setStatus(null)
    setStatus(await api.getClaudeStatus(refresh))
  }, [])
  useEffect(() => void check(), [check])
  return { status, check }
}
