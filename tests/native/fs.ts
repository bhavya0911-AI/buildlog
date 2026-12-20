import { host } from '../../src/runtime/host'
export * from '../../src/runtime/node-fs'

const more = host as any
export const rmSync = (path: string, _options?: unknown): void => more.remove(path)
export const renameSync = (from: string, to: string): void => more.rename(from, to)
export const mkdtempSync = (prefix: string): string => more.mkdtemp(prefix)
