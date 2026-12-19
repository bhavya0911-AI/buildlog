import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'

export interface Root {
  path: string
  exists: boolean
  source: string
}

export interface TranscriptFile {
  sessionId: string
  path: string
  root: string
  size: number
  mtimeMs: number
  agents: { id: string; path: string; size: number; mtimeMs: number }[]
}

const expand = (path: string, home: string) => resolve(path.replace(/^~(?=$|[\\/])/, home))

/**
 * Where Claude Code may keep its data. CLAUDE_CONFIG_DIR wins when set; the default folder is
 * always checked too, because sessions made before the variable was set are still there.
 */
export function findRoots(options: { env?: NodeJS.ProcessEnv; shellConfigDir?: string | null; extra?: string[]; home?: string } = {}): Root[] {
  const home = options.home ?? homedir()
  const env = options.env ?? process.env
  const candidates: [string, string, boolean][] = []
  for (const dir of (env.CLAUDE_CONFIG_DIR ?? '').split(',').filter((d) => d.trim())) candidates.push([dir.trim(), 'CLAUDE_CONFIG_DIR', true])
  if (options.shellConfigDir) candidates.push([options.shellConfigDir, 'Reported by Claude Code', true])
  for (const dir of options.extra ?? []) candidates.push([dir, 'Added by you', true])
  candidates.push([join(home, '.claude'), 'Default location', true])
  candidates.push([join(env.XDG_CONFIG_HOME || join(home, '.config'), 'claude'), 'XDG location', false])

  const roots = new Map<string, Root>()
  for (const [dir, source, always] of candidates) {
    let path = expand(dir, home)
    if (basename(path) === 'projects') path = dirname(path)
    const exists = existsSync(join(path, 'projects'))
    if (!roots.has(path) && (exists || always)) roots.set(path, { path, exists, source })
  }
  return [...roots.values()]
}

const SESSION_FILE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i

function list(dir: string) {
  try {
    return readdirSync(dir, { withFileTypes: true })
  } catch {
    return []
  }
}

function agentFiles(dir: string): TranscriptFile['agents'] {
  const out: TranscriptFile['agents'] = []
  for (const entry of list(dir)) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...agentFiles(path))
    else {
      const id = /^agent-(.+)\.jsonl$/.exec(entry.name)?.[1]
      if (!id) continue
      try {
        const { size, mtimeMs } = statSync(path)
        out.push({ id, path, size, mtimeMs })
      } catch { /* removed while we looked */ }
    }
  }
  return out
}

export function findTranscripts(roots: Root[]): TranscriptFile[] {
  const found = new Map<string, TranscriptFile>()
  for (const root of roots) {
    if (!root.exists) continue
    const projects = join(root.path, 'projects')
    for (const project of list(projects)) {
      if (!project.isDirectory()) continue
      const dir = join(projects, project.name)
      for (const file of list(dir)) {
        const sessionId = SESSION_FILE.exec(file.name)?.[1]
        if (!sessionId || !file.isFile()) continue
        const path = join(dir, file.name)
        try {
          const { size, mtimeMs } = statSync(path)
          if (size === 0) continue
          const known = found.get(sessionId)
          // The same session can be left in two folders when a project moves. The newest one is current.
          if (known && known.mtimeMs >= mtimeMs) continue
          found.set(sessionId, { sessionId, path, root: root.path, size, mtimeMs, agents: agentFiles(join(dir, sessionId, 'subagents')) })
        } catch { /* removed while we looked */ }
      }
    }
  }
  return [...found.values()].sort((a, b) => b.mtimeMs - a.mtimeMs)
}

/** Sessions a running Claude Code is working on right now, from the process records it keeps. Windows left open and idle do not count. */
export function findLiveSessions(roots: Root[]): Set<string> {
  const live = new Set<string>()
  for (const root of roots) {
    for (const file of list(join(root.path, 'sessions'))) {
      // The folder also holds private .key files. Only process records are read.
      if (!/^\d+\.json$/.test(file.name)) continue
      try {
        const record = JSON.parse(readFileSync(join(root.path, 'sessions', file.name), 'utf8'))
        process.kill(record.pid, 0)
        if (typeof record.sessionId === 'string' && typeof record.status === 'string' && record.status !== 'idle') live.add(record.sessionId)
      } catch { /* finished process, or a record being written */ }
    }
  }
  return live
}

/** Every session a running Claude Code has open, working or waiting, with the process that has it. */
export function findOpenSessions(roots: Root[]): Map<string, { pid: number; busy: boolean }> {
  const open = new Map<string, { pid: number; busy: boolean }>()
  for (const root of roots) {
    for (const file of list(join(root.path, 'sessions'))) {
      // The folder also holds private .key files. Only process records are read.
      if (!/^\d+\.json$/.test(file.name)) continue
      try {
        const record = JSON.parse(readFileSync(join(root.path, 'sessions', file.name), 'utf8'))
        process.kill(record.pid, 0)
        if (typeof record.sessionId === 'string' && typeof record.pid === 'number') open.set(record.sessionId, { pid: record.pid, busy: typeof record.status === 'string' && record.status !== 'idle' })
      } catch { /* finished process, or a record being written */ }
    }
  }
  return open
}

/** Folder names replace separators with dashes, which cannot be undone exactly. Last resort only. */
export function pathFromFolder(folder: string): string {
  return folder.replace(/^-/, '/').replace(/-/g, '/')
}
