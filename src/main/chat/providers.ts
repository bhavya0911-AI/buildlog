import { execFile, spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { AgentId, ChatModel } from '@shared/chat'
import { cleanEnv } from '../ai/claude-cli'

export const validModel = (id: unknown): id is string => typeof id === 'string' && /^[a-z0-9][a-z0-9._[\]-]{0,99}$/i.test(id)

function run(file: string, args: string[], hint: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(file, args, { env: cleanEnv(), timeout: 20000 }, (err, out, stderr) =>
      err ? reject(new Error(hint)) : resolve(out + '\n' + stderr))
  })
}

export async function providerModels(agent: AgentId): Promise<ChatModel[]> {
  if (agent === 'antigravity') {
    const hint = 'Install Antigravity CLI and run “agy login” in Terminal, then check again.'
    const out = await run('agy', ['models'], hint)
    const models = out.split(/\r?\n/).flatMap((line) => {
      const [id, name] = line.trim().split('\t')
      return validModel(id) && name ? [{ id, name, description: '' }] : []
    })
    if (!models.length) throw new Error(hint)
    return models
  }
  if (agent !== 'chatgpt') throw new Error('Unknown provider')
  const hint = 'Install Codex CLI and run “codex login” in Terminal with your ChatGPT account, then check again.'
  if (!/logged in using chatgpt/i.test(await run('codex', ['login', 'status'], hint))) throw new Error(hint)
  try {
    const file = join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'models_cache.json')
    const models: ChatModel[] = JSON.parse(readFileSync(file, 'utf8')).models
      .filter((m: any) => validModel(m.slug) && m.visibility === 'list')
      .map((m: any) => ({ id: m.slug, name: m.display_name || m.slug, description: m.description || '' }))
    if (models.length) return models
  } catch { /* Codex fills its cache after the first run. */ }
  return [{ id: 'default', name: 'Codex default', description: 'Uses your Codex settings' }]
}

export function jsonProcess(file: string, args: string[], cwd: string, receive: (message: any) => void, closed: (error: string | null) => void) {
  const child = spawn(file, args, { cwd, env: cleanEnv(file.includes('/') ? file : undefined) })
  let buffer = '', error = ''
  const read = (line: string) => {
    if (!line.trim()) return
    let data
    try { data = JSON.parse(line) } catch { return }
    if (data && typeof data === 'object') receive(data)
  }
  child.stdout.setEncoding('utf8').on('data', (chunk) => {
    const lines = (buffer + chunk).split('\n')
    buffer = lines.pop()!
    lines.forEach(read)
  })
  child.stderr.setEncoding('utf8').on('data', (chunk) => { error = (error + chunk).slice(-2000) })
  child.on('error', (e) => { error = e.message })
  child.stdin.on('error', () => {}) // A failed launch can also close the input pipe.
  child.on('close', (code) => {
    read(buffer)
    closed(code === 0 ? null : error.trim() || file + ' stopped unexpectedly.')
  })
  return child
}
