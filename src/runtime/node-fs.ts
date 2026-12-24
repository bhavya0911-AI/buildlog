import { host } from './host'

const exists = (path: string) => host.exists(path)
export const existsSync = exists
export const constants = { F_OK: 0, X_OK: 1, W_OK: 2, R_OK: 4 }

export function statSync(path: string, options?: { throwIfNoEntry?: boolean }) {
  if (options?.throwIfNoEntry === false && !exists(path)) return undefined
  const [size, mtimeMs, ino, dir, file] = JSON.parse(host.stat(path)) as [number, number, number, 0 | 1, 0 | 1]
  return { size, mtimeMs, ino, isDirectory: () => dir === 1, isFile: () => file === 1 }
}

export function readdirSync(path: string, options?: { withFileTypes?: boolean }): any[] {
  // Node gives names in order, which decides ties between files.
  const list = (JSON.parse(host.readdir(path)) as [string, 0 | 1 | 2][]).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  return options?.withFileTypes ? list.map(([name, type]) => ({ name, isDirectory: () => type === 1, isFile: () => type === 2 })) : list.map(([name]) => name)
}

export const readFileSync = (path: string, _encoding: 'utf8'): string => host.readFile(path)
export const writeFileSync = (path: string, text: string, _encoding?: string): void => host.writeFile(path, text, false)
export const appendFileSync = (path: string, text: string): void => host.writeFile(path, text, true)
export const openSync = (path: string, _flags: 'r'): number => host.open(path)
export const closeSync = (fd: number): void => host.close(fd)
export const readSync = (fd: number, into: Uint8Array, offset: number, length: number, position: number): number => host.read(fd, into, offset, length, position)
export const mkdirSync = (path: string, options?: { recursive?: boolean }): void => host.mkdir(path, options?.recursive === true)
export const accessSync = (path: string, mode = 0): void => host.access(path, mode)
export const realpathSync = Object.assign((path: string) => host.realpath(path), { native: (path: string) => host.realpath(path) })

/* ------------------------------------------------------------------ watching */

export interface FSWatcher { close(): void; on(event: 'error', listener: () => void): void }
type Listener = (event: 'change', name: string | null) => void
const watching = new Map<number, Listener>()
;(globalThis as any).__watch = (id: number, names: string) => {
  for (const name of names ? names.split('\n') : [null]) watching.get(id)?.('change', name)
}

export function watch(path: string, _options: { recursive: true }, changed: Listener): FSWatcher {
  const id = host.watch(path)
  watching.set(id, changed)
  return {
    on: () => {},
    close: () => {
      if (watching.delete(id)) host.unwatch(id)
    },
  }
}
