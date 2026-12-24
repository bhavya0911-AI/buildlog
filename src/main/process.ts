import { execFile, spawn } from 'node:child_process'
import { homedir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'

/**
 * Apps opened from the Dock do not inherit the shell's PATH, and an app started from inside
 * Claude Code inherits that session's variables. Build a clean environment for both cases.
 */
export function cleanEnv(binary = ''): NodeJS.ProcessEnv {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    !/^(?:CLAUDE|ELECTRON_|NODE_OPTIONS)/.test(key) || key === 'CLAUDE_CONFIG_DIR' || /^CLAUDE_CODE_(?:USE_|SKIP_|OAUTH_TOKEN$)/.test(key)))
  const extra = ['/opt/homebrew/bin', '/usr/local/bin', join(homedir(), '.local/bin')]
  env.PATH = [...new Set([binary.includes('/') && dirname(binary), ...(env.PATH ?? '').split(delimiter), ...extra].filter(Boolean))].join(delimiter)
  return env
}

interface Ran { ok: boolean; missing: boolean; stdout: string; stderr: string; error: string }

/** Runs a command to its end. Never fails: what went wrong is in the answer. */
export const run = (file: string, args: string[], timeout: number, cwd?: string): Promise<Ran> => new Promise((done) => {
  execFile(file, args, { cwd, env: cleanEnv(file), timeout, maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) =>
    done({ ok: !error, missing: (error as NodeJS.ErrnoException | null)?.code === 'ENOENT', stdout, stderr, error: error?.message ?? '' }))
})

/** A program that prints one JSON message per line. `closed` gets what it said about ending badly. */
export function jsonProcess(file: string, args: string[], cwd: string, receive: (message: any) => void, closed: (said: string, code: number | null) => void, env = cleanEnv(file)) {
  const child = spawn(file, args, { cwd, env })
  let buffer = ''
  let error = ''
  const read = (line: string) => {
    try {
      const data = JSON.parse(line)
      if (data && typeof data === 'object') receive(data)
    } catch { /* not a message, or an odd one: neither ends the conversation */ }
  }
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
    const lines = (buffer + chunk).split('\n')
    buffer = lines.pop()!
    lines.forEach(read)
  })
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => { error = (error + chunk).slice(-4_000) })
  child.on('error', (e) => { error = e.message })
  child.stdin.on('error', () => {}) // A failed launch can also close the input pipe.
  child.on('close', (code) => {
    read(buffer)
    closed(error.trim(), code)
  })
  return child
}
export const sendJson = (child: ReturnType<typeof jsonProcess>, ...messages: object[]): void => void child.stdin.write(messages.map((m) => `${JSON.stringify(m)}\n`).join(''))
