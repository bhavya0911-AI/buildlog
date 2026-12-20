import { host } from './host'

type Listener = (...args: any[]) => void
class Events {
  private readonly listeners = new Map<string, Listener[]>()
  on(event: string, listener: Listener): this {
    this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener])
    return this
  }
  emit(event: string, ...args: unknown[]): void {
    for (const listener of this.listeners.get(event) ?? []) listener(...args)
  }
  /** Text always arrives as whole characters. */
  setEncoding(_encoding: 'utf8'): this { return this }
}

const SIGNALS: Record<string, number> = { SIGINT: 2, SIGKILL: 9, SIGTERM: 15 }
const running = new Map<number, ChildProcess>()
;(globalThis as any).__child = (id: number, event: 'stdout' | 'stderr' | 'close', value: any, signal: number | null) => {
  const child = running.get(id)
  if (!child) return
  if (event !== 'close') return child[event].emit('data', value)
  running.delete(id)
  child.exitCode = value
  child.stdin.writable = false
  child.emit('close', value, signal)
}

class Input extends Events {
  writable = true
  constructor(private readonly child: ChildProcess) { super() }
  write(text: string): void { if (this.writable) host.childWrite(this.child.id, text) }
  end(text?: string): void {
    if (text) this.write(text)
    if (this.writable) host.childEnd(this.child.id)
    this.writable = false
  }
}

export class ChildProcess extends Events {
  id = 0
  pid: number | undefined
  exitCode: number | null = null
  readonly stdin = new Input(this)
  readonly stdout = new Events()
  readonly stderr = new Events()
  kill(signal: string = 'SIGTERM'): boolean { return this.id > 0 && host.childKill(this.id, SIGNALS[signal] ?? 15) }
}

interface Options { cwd?: string; env?: Record<string, string | undefined>; timeout?: number; maxBuffer?: number; [other: string]: unknown }

export function spawn(file: string, args: string[], options: Options = {}): ChildProcess {
  const child = new ChildProcess()
  try {
    const [id, pid] = JSON.parse(host.spawn(JSON.stringify({ file, args, cwd: options.cwd, env: options.env }))) as [number, number]
    child.id = id
    child.pid = pid
    running.set(id, child)
  } catch (error) {
    child.stdin.writable = false
    // As in Node, listeners are added before this is told.
    setTimeout(() => {
      child.emit('error', error)
      child.emit('close', -2, null)
    })
  }
  return child
}

export function execFile(file: string, args: string[], options: Options, done: (error: Error | null, stdout: string, stderr: string) => void): void {
  const child = spawn(file, args, options)
  let stdout = ''
  let stderr = ''
  let problem: Error | null = null
  const limit = options.maxBuffer ?? 1_048_576
  const add = (now: string, text: string) => {
    if (now.length + text.length > limit) {
      problem ??= new Error('maxBuffer length exceeded')
      child.kill()
    }
    return (now + text).slice(0, limit)
  }
  child.stdout.on('data', (text: string) => (stdout = add(stdout, text)))
  child.stderr.on('data', (text: string) => (stderr = add(stderr, text)))
  child.on('error', (error: Error) => (problem ??= error))
  const timer = options.timeout ? setTimeout(() => {
    problem ??= new Error('Timed out')
    child.kill()
  }, options.timeout) : null
  child.on('close', (code: number | null) => {
    if (timer) clearTimeout(timer)
    done(problem ?? (code === 0 ? null : new Error(`Command failed: ${file}`)), stdout, stderr)
  })
}
