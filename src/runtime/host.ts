/**
 * What the native app gives the TypeScript it runs (native/Engine.swift). Nothing here exists in Node:
 * the tests run the same code on Node itself, and `npm run test:native` runs them on this.
 */
export interface Host {
  info(): string
  log(text: string): void
  timer(ms: number): number
  cancelTimer(id: number): void
  uuid(): string
  hash(algorithm: string, data: string | Uint8Array): string
  kill(pid: number, signal: number): true
  decode(bytes: Uint8Array, from: number, to: number): string
  encodeInto(text: string, bytes: Uint8Array): number
  byteLength(text: string): number
  stat(path: string): string
  exists(path: string): boolean
  access(path: string, mode: number): void
  readdir(path: string): string
  readFile(path: string): string
  writeFile(path: string, text: string, append: boolean): void
  open(path: string): number
  read(fd: number, into: Uint8Array, offset: number, length: number, position: number): number
  close(fd: number): void
  mkdir(path: string, recursive: boolean): void
  realpath(path: string): string
  dbOpen(path: string, readOnly: boolean): number
  dbClose(db: number): void
  dbExec(db: number, sql: string): void
  dbCheck(db: number, sql: string): void
  dbRun(db: number, sql: string, ...values: unknown[]): void
  dbAll(db: number, sql: string, ...values: unknown[]): string
  dbGet(db: number, sql: string, ...values: unknown[]): string | undefined
  spawn(options: string): string
  childWrite(id: number, text: string): void
  childEnd(id: number): void
  childKill(id: number, signal: number): boolean
  watch(path: string): number
  unwatch(id: number): void
}

export const host = (globalThis as unknown as { __host: Host }).__host
export const info = JSON.parse(host.info()) as { env: Record<string, string>; pid: number; home: string; tmp: string; platform: 'darwin' }
