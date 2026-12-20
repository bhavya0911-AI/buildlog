/** The globals Node has and JavaScriptCore does not. Only what Buildlog uses. Imported before anything else. */
import { host, info } from './host'
import { Buffer } from './buffer'

const scope = globalThis as any

/* ------------------------------------------------------------------ timers */

const waiting = new Map<number, () => void>()
class Timer {
  constructor(readonly id: number) {}
  unref() { return this }
  ref() { return this }
}
scope.__timer = (id: number) => {
  const run = waiting.get(id)
  waiting.delete(id)
  run?.()
}
scope.setTimeout = (run: (...args: unknown[]) => void, ms = 0, ...args: unknown[]) => {
  const id = host.timer(ms)
  waiting.set(id, () => run(...args))
  return new Timer(id)
}
scope.clearTimeout = (timer?: Timer | null) => {
  if (timer && waiting.delete(timer.id)) host.cancelTimer(timer.id)
}
scope.setImmediate = (run: (...args: unknown[]) => void, ...args: unknown[]) => scope.setTimeout(run, 0, ...args)
scope.clearImmediate = scope.clearTimeout

/* ------------------------------------------------------------------ process */

const text = (value: unknown) => (typeof value === 'string' ? value : value instanceof Error ? `${value.name}: ${value.message}\n${value.stack ?? ''}` : JSON.stringify(value))
const log = (...values: unknown[]) => host.log(values.map(text).join(' '))
scope.console = { log, info: log, warn: log, error: log, debug: log }
scope.process = { env: info.env, pid: info.pid, platform: info.platform, kill: (pid: number, signal = 15) => host.kill(pid, signal) }
scope.Buffer = Buffer

/* ------------------------------------------------------------------ cancelling */

class DOMException extends Error {
  constructor(message = '', name = 'Error') {
    super(message)
    this.name = name
  }
}

class AbortSignal {
  aborted = false
  reason: unknown = undefined
  private listeners = new Map<() => void, boolean>()
  addEventListener(_type: 'abort', listener: () => void, options?: { once?: boolean }) { this.listeners.set(listener, options?.once === true) }
  removeEventListener(_type: 'abort', listener: () => void) { this.listeners.delete(listener) }
  throwIfAborted() { if (this.aborted) throw this.reason }
  /** Not part of the standard: only AbortController and any() call this. */
  fire(reason: unknown) {
    if (this.aborted) return
    this.aborted = true
    this.reason = reason
    for (const [listener, once] of [...this.listeners]) {
      if (once) this.listeners.delete(listener)
      listener()
    }
  }
  static any(signals: AbortSignal[]): AbortSignal {
    const either = new AbortSignal()
    const done = signals.find((s) => s.aborted)
    if (done) either.fire(done.reason)
    else for (const s of signals) s.addEventListener('abort', () => either.fire(s.reason), { once: true })
    return either
  }
}
class AbortController {
  readonly signal = new AbortSignal()
  abort(reason: unknown = new DOMException('This operation was aborted', 'AbortError')) { this.signal.fire(reason) }
}
Object.assign(scope, { DOMException, AbortSignal, AbortController })

/** Only for file:// addresses, where all that is wanted is the path. */
scope.URL ??= class URL {
  readonly pathname: string
  constructor(address: string) {
    const parts = /^([a-z][a-z0-9+.-]*):\/\/[^/?#]*([^?#]*)/i.exec(address)
    if (!parts) throw new TypeError('Invalid URL')
    const out: string[] = []
    const segments = (parts[2] || '/').split('/').slice(1)
    for (const [i, segment] of segments.entries()) {
      const plain = segment.replace(/%2e/gi, '.')
      if (plain === '..') out.pop()
      if (plain === '.' || plain === '..') { if (i === segments.length - 1) out.push('') } else out.push(segment)
    }
    this.pathname = `/${out.join('/')}`
  }
}
