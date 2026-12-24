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

/** What each folder held when it was last looked at. One that changes is taken out, so only that one is read again. */
export class Seen {
  private readonly folders = new Map<string, unknown>()
  of<T>(folder: string, look: () => T): T {
    if (!this.folders.has(folder)) this.folders.set(folder, look())
    return this.folders.get(folder) as T
  }
  /** `name` is a path below `root`, whose first part is one of these folders. Without it, anything there may have changed. */
  forget(root?: string, name?: string | null): void {
    if (root && name) this.folders.delete(join(root, name.split('/')[0]))
    else this.folders.clear()
  }
}

function transcriptsIn(dir: string, root: string): TranscriptFile[] {
  const files = list(dir)
  const folders = new Set(files.filter((f) => !f.isFile()).map((f) => f.name))
  return files.flatMap((file) => {
    const sessionId = SESSION_FILE.exec(file.name)?.[1]
    if (!sessionId || !file.isFile()) return []
    const path = join(dir, file.name)
    try {
      const { size, mtimeMs } = statSync(path)
      return size === 0 ? [] : [{ sessionId, path, root, size, mtimeMs, agents: folders.has(sessionId) ? agentFiles(join(dir, sessionId, 'subagents')) : [] }]
    } catch {
      return [] // removed while we looked
    }
  })
}

export function findTranscripts(roots: Root[], seen = new Seen()): TranscriptFile[] {
  const found = new Map<string, TranscriptFile>()
  for (const root of roots) {
    if (!root.exists) continue
    const projects = join(root.path, 'projects')
    for (const project of list(projects)) {
      if (!project.isDirectory()) continue
      const dir = join(projects, project.name)
      for (const file of seen.of(dir, () => transcriptsIn(dir, root.path))) {
        // The same session can be left in two folders when a project moves. The newest one is current.
        const known = found.get(file.sessionId)
        if (!known || known.mtimeMs < file.mtimeMs) found.set(file.sessionId, file)
      }
    }
  }
  return [...found.values()].sort((a, b) => b.mtimeMs - a.mtimeMs)
}

/** Every session a running Claude Code has open, with the process that has it. Not busy means a window left open and idle. */
export function findOpenSessions(roots: Root[]): Map<string, { pid: number; busy: boolean }> {
  const open = new Map<string, { pid: number; busy: boolean }>()
  for (const root of roots) {
    for (const file of list(join(root.path, 'sessions'))) {
      // The folder also holds private .key files. Only process records are read.
      if (!/^\d+\.json$/.test(file.name)) continue
      try {
        const { pid, sessionId, status } = JSON.parse(readFileSync(join(root.path, 'sessions', file.name), 'utf8'))
        process.kill(pid, 0)
        if (typeof sessionId === 'string') open.set(sessionId, { pid, busy: typeof status === 'string' && status !== 'idle' })
      } catch { /* finished process, or a record being written */ }
    }
  }
  return open
}

/** Folder names replace separators with dashes, which cannot be undone exactly. Last resort only. */
export function pathFromFolder(folder: string): string {
  return folder.replace(/^-/, '/').replace(/-/g, '/')
}
