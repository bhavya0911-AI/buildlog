import { accessSync, constants, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'
import type { ClaudeStatus } from '@shared/types'
import { jsonProcess, run } from '../process'

const runnable = (path: string) => {
  try {
    accessSync(path, constants.X_OK)
    return true
  } catch {
    return false
  }
}

async function findBinary(): Promise<string | null> {
  const places = ['.local/bin', '.claude/local', '/opt/homebrew/bin', '/usr/local/bin', '.npm-global/bin', '.bun/bin', '.volta/bin'].map((dir) => (dir.startsWith('/') ? dir : join(homedir(), dir)))
  const found = [...(process.env.PATH ?? '').split(delimiter), ...places].find((dir) => dir && runnable(join(dir, 'claude')))
  if (found) return join(found, 'claude')
  // Version managers such as nvm only add themselves to PATH inside the user's shell.
  const { stdout } = await run(process.env.SHELL ?? '/bin/zsh', ['-ilc', 'command -v claude'], 8_000)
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
  const version = /\d+\.\d+\.\d+/.exec((await run(path, ['--version'], 15_000)).stdout)?.[0] ?? null
  if (!version) return fail('error', `Claude Code was found at ${path} but did not start.`, null, path)
  const help = await run(path, ['--help'], 15_000)
  const flags = new Set(help.stdout.match(/--[a-z][a-z-]+/g) ?? [])
  if (!REQUIRED.every((flag) => flags.has(flag))) return fail('outdated', `Claude Code ${version} cannot run without tools. Update it with "claude update", then check again.`, version, path)

  const auth = await run(path, ['auth', 'status'], 15_000)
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
  return ['-p', '--tools', '', '--no-session-persistence', '--output-format', 'stream-json', '--verbose', '--system-prompt', system,
    ...['--include-partial-messages', '--strict-mcp-config', '--safe-mode', '--disable-slash-commands'].filter((flag) => flags.has(flag))]
}

export interface AskOptions {
  system: string
  input: string
  /** An empty folder, so Claude starts with no project in view. */
  workdir: string
  signal: AbortSignal
  onText: (text: string) => void
}

const SILENCE = 6 * 60_000

export async function askClaude({ system, input, workdir, signal, onText }: AskOptions): Promise<{ text: string; model: string | null }> {
  const { status, flags } = await claudeConnection()
  if (status.state !== 'ready' || !status.path) throw new Error(status.message)
  if (signal.aborted) throw new DOMException('Cancelled', 'AbortError')
  mkdirSync(workdir, { recursive: true })

  return new Promise((done, fail) => {
    let streamed = ''
    let final: string | null = null
    let model: string | null = null
    let problem: string | null = null
    let timer: NodeJS.Timeout
    const stop = (reason: string | null) => {
      problem ??= reason
      child.kill('SIGTERM')
      setTimeout(() => child.kill('SIGKILL'), 3_000).unref()
    }
    const alive = () => {
      clearTimeout(timer)
      timer = setTimeout(() => stop('Claude stopped responding. Try again.'), SILENCE)
    }
    const abort = () => stop(null)
    const child = jsonProcess(status.path!, buildArgs(flags, system), workdir, (event) => {
      alive()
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
    }, (said, code) => {
      clearTimeout(timer)
      signal.removeEventListener('abort', abort)
      if (signal.aborted) return fail(new DOMException('Cancelled', 'AbortError'))
      const text = (final ?? streamed).trim()
      if (problem || code !== 0 || !text) return fail(new Error(problem || said.split('\n').at(-1) || `Claude Code exited with code ${code}.`))
      done({ text, model })
    })
    signal.addEventListener('abort', abort, { once: true })
    alive()
    child.stdin.end(input)
  })
}
