import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { accessSync, constants, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import type { ClaudeStatus } from '@shared/types'

const windows = process.platform === 'win32'

/**
 * Apps opened from the Dock do not inherit the shell's PATH, and an app started from inside
 * Claude Code inherits that session's variables. Build a clean environment for both cases.
 */
export function cleanEnv(binary?: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [key, value] of Object.entries(process.env)) {
    const provider = /^CLAUDE_CODE_(?:USE_|SKIP_|OAUTH_TOKEN$)/.test(key)
    if (/^(?:CLAUDE|CLAUDECODE|ELECTRON_|NODE_OPTIONS)/.test(key) && key !== 'CLAUDE_CONFIG_DIR' && !provider) continue
    env[key] = value
  }
  const extra = windows ? [] : ['/opt/homebrew/bin', '/usr/local/bin', join(homedir(), '.local/bin')]
  env.PATH = [...new Set([binary && dirname(binary), ...(env.PATH ?? '').split(delimiter), ...extra].filter(Boolean))].join(delimiter)
  return env
}

function run(file: string, args: string[], timeout = 15_000): Promise<{ ok: boolean; stdout: string; stderr: string }> {
  return new Promise((done) => {
    execFile(file, args, { env: cleanEnv(file), timeout, windowsHide: true, maxBuffer: 4_000_000, shell: windows && /\.(?:cmd|bat)$/i.test(file) }, (error, stdout, stderr) => done({ ok: !error, stdout, stderr }))
  })
}

const runnable = (path: string) => {
  try {
    accessSync(path, constants.X_OK)
    return true
  } catch {
    return false
  }
}

async function findBinary(): Promise<string | null> {
  const home = homedir()
  const names = windows ? ['claude.exe', 'claude.cmd'] : ['claude']
  const dirs = [
    ...(process.env.PATH ?? '').split(delimiter),
    join(home, '.local/bin'), join(home, '.claude/local'), '/opt/homebrew/bin', '/usr/local/bin', join(home, '.npm-global/bin'), join(home, '.bun/bin'), join(home, '.volta/bin'),
    ...(windows ? [join(process.env.APPDATA ?? home, 'npm')] : []),
  ]
  for (const dir of dirs) for (const name of names) if (dir && runnable(join(dir, name))) return join(dir, name)
  if (windows) return null
  // Version managers such as nvm only add themselves to PATH inside the user's shell.
  const shell = process.env.SHELL ?? '/bin/zsh'
  const { stdout } = await run(shell, ['-ilc', 'command -v claude'], 8_000)
  const path = stdout.trim().split('\n').at(-1)?.trim()
  return path?.startsWith('/') && runnable(path) ? path : null
}

interface Connection {
  status: ClaudeStatus
  flags: Set<string>
  configDir: string | null
}

let connection: Promise<Connection> | null = null

/** These are what make the run read-only. Without them Buildlog refuses to start Claude. */
const REQUIRED = ['--tools', '--no-session-persistence', '--output-format', '--system-prompt']

async function connect(): Promise<Connection> {
  const fail = (state: ClaudeStatus['state'], message: string, version: string | null = null, path: string | null = null): Connection => ({ status: { state, version, path, account: null, message }, flags: new Set(), configDir: null })
  const path = await findBinary()
  if (!path) return fail('missing', 'Claude Code was not found on this computer. Install it, then check again.')
  const version = /\d+\.\d+\.\d+/.exec((await run(path, ['--version'])).stdout)?.[0] ?? null
  if (!version) return fail('error', `Claude Code was found at ${path} but did not start.`, null, path)
  const help = await run(path, ['--help'])
  const flags = new Set(help.stdout.match(/--[a-z][a-z-]+/g) ?? [])
  if (!REQUIRED.every((flag) => flags.has(flag))) return fail('outdated', `Claude Code ${version} cannot run without tools. Update it with "claude update", then check again.`, version, path)

  const auth = await run(path, ['auth', 'status'])
  let configDir: string | null = null
  let account: string | null = null
  try {
    const info = JSON.parse(auth.stdout)
    configDir = typeof info.configDirectory === 'string' ? info.configDirectory : null
    account = info.subscriptionType ? `Claude ${info.subscriptionType[0].toUpperCase()}${info.subscriptionType.slice(1)}` : info.authMethod === 'claude.ai' ? 'Claude account' : 'API account'
    if (info.loggedIn === false) return { ...fail('signed-out', 'Claude Code is installed but signed out. Run "claude auth login" in a terminal, then check again.', version, path), configDir }
  } catch { /* older versions have no auth command; a failed run will say so */ }
  return { status: { state: 'ready', version, path, account, message: 'Connected' }, flags, configDir }
}

export async function claudeConnection(refresh = false): Promise<Connection> {
  if (refresh || !connection) connection = connect()
  const result = await connection
  if (result.status.state !== 'ready') connection = null
  return result
}

/** Exactly what Buildlog runs. No tools, no MCP servers, no hooks, no saved session. */
export function buildArgs(flags: Set<string>, system: string): string[] {
  const args = ['-p', '--tools', '', '--no-session-persistence', '--output-format', 'stream-json', '--verbose', '--system-prompt', system]
  if (flags.has('--include-partial-messages')) args.push('--include-partial-messages')
  if (flags.has('--strict-mcp-config')) args.push('--strict-mcp-config')
  if (flags.has('--safe-mode')) args.push('--safe-mode')
  if (flags.has('--disable-slash-commands')) args.push('--disable-slash-commands')
  return args
}

export interface AskOptions {
  system: string
  input: string
  /** An empty folder, so Claude starts with no project in view. */
  workdir: string
  signal: AbortSignal
  onText: (text: string) => void
}

export class ClaudeError extends Error {}

const SILENCE = 6 * 60_000

export async function askClaude({ system, input, workdir, signal, onText }: AskOptions): Promise<{ text: string; model: string | null }> {
  const { status, flags } = await claudeConnection()
  if (status.state !== 'ready' || !status.path) throw new ClaudeError(status.message)
  if (signal.aborted) throw new DOMException('Cancelled', 'AbortError')
  mkdirSync(workdir, { recursive: true })

  return new Promise((done, fail) => {
    const child: ChildProcess = spawn(status.path!, buildArgs(flags, system), { cwd: workdir, env: cleanEnv(status.path!), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    let streamed = ''
    let final: string | null = null
    let model: string | null = null
    let problem: string | null = null
    let stderr = ''
    let carry = ''
    let timer: NodeJS.Timeout
    const alive = () => {
      clearTimeout(timer)
      timer = setTimeout(() => stop('Claude stopped responding. Try again.'), SILENCE)
    }
    const stop = (reason: string | null) => {
      problem ??= reason
      child.kill('SIGTERM')
      setTimeout(() => child.kill('SIGKILL'), 3_000).unref()
    }
    const abort = () => stop(null)
    signal.addEventListener('abort', abort, { once: true })
    alive()

    const handle = (event: any) => {
      if (event.type === 'system' && event.subtype === 'init') {
        model = event.model ?? null
        // Belt and braces: if a tool is somehow available, do not continue.
        if (Array.isArray(event.tools) && event.tools.length) stop('Claude Code started with tools enabled, so Buildlog stopped it. Nothing was changed.')
      } else if (event.type === 'stream_event' && event.event?.type === 'content_block_delta' && event.event.delta?.type === 'text_delta') {
        streamed += event.event.delta.text
        onText(event.event.delta.text)
      } else if (event.type === 'result') {
        if (event.is_error || (event.subtype && event.subtype !== 'success')) problem ??= String(event.result ?? event.errors?.join(' ') ?? 'Claude could not finish the request.')
        else if (typeof event.result === 'string') final = event.result
      }
    }
    child.stdout!.setEncoding('utf8').on('data', (chunk: string) => {
      alive()
      carry += chunk
      const lines = carry.split('\n')
      carry = lines.pop()!
      for (const line of lines) {
        if (!line.trim()) continue
        try {
          handle(JSON.parse(line))
        } catch { /* not an event */ }
      }
    })
    child.stderr!.setEncoding('utf8').on('data', (chunk: string) => (stderr = (stderr + chunk).slice(-4_000)))
    child.on('error', (error) => (problem ??= error.message))
    child.stdin!.on('error', () => { /* closed early; the exit handler explains */ })
    child.on('close', (code) => {
      clearTimeout(timer)
      signal.removeEventListener('abort', abort)
      if (signal.aborted) return fail(new DOMException('Cancelled', 'AbortError'))
      const text = (final ?? streamed).trim()
      if (problem || code !== 0 || !text) return fail(new ClaudeError(problem || stderr.trim().split('\n').at(-1) || `Claude Code exited with code ${code}.`))
      done({ text, model })
    })
    child.stdin!.end(input)
  })
}
