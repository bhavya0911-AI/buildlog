/** POSIX paths, as Node works them out. */
export const sep = '/'
export const delimiter = ':'

export function normalize(path: string): string {
  if (!path) return '.'
  const absolute = path[0] === '/'
  const out: string[] = []
  for (const part of path.split('/')) {
    if (!part || part === '.') continue
    if (part !== '..') out.push(part)
    else if (out.length && out.at(-1) !== '..') out.pop()
    else if (!absolute) out.push('..')
  }
  const body = out.join('/')
  const trailing = path.endsWith('/') && body ? '/' : ''
  return absolute ? `/${body}${trailing}` : body ? body + trailing : trailing ? './' : '.'
}
export const join = (...parts: string[]): string => normalize(parts.filter(Boolean).join('/'))
export const isAbsolute = (path: string): boolean => path.startsWith('/')

export function resolve(...parts: string[]): string {
  let path = ''
  for (const part of [...parts].reverse()) {
    if (!part) continue
    path = path ? `${part}/${path}` : part
    if (part[0] === '/') break
  }
  // The app is started by macOS, so its working folder is the root.
  const full = normalize(path[0] === '/' ? path : `/${path}`)
  return full.length > 1 && full.endsWith('/') ? full.slice(0, -1) : full
}

export function basename(path: string, extension = ''): string {
  const base = path.replace(/\/+$/, '').split('/').pop()!
  return extension && base !== extension && base.endsWith(extension) ? base.slice(0, -extension.length) : base
}

export function dirname(path: string): string {
  const trimmed = path.replace(/(?<=.)\/+$/, '')
  const at = trimmed.lastIndexOf('/')
  if (at === -1) return '.'
  return trimmed.slice(0, at).replace(/\/+$/, '') || '/'
}
