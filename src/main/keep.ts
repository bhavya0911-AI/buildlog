import { statSync } from 'node:fs'

/** Changes whenever a file does. */
export const stamp = (path: string) => {
  const stat = statSync(path, { throwIfNoEntry: false })
  return stat ? [stat.size, stat.mtimeMs, stat.ino] : null
}

/** Keeps the last answer for as long as what it was made from stays the same. */
export function keep<T>(): (from: unknown, make: () => T) => T {
  let last: { key: string; value: T } | undefined
  return (from, make) => {
    const key = JSON.stringify(from)
    if (last?.key !== key) last = { key, value: make() }
    return last.value
  }
}
