import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { AgentId, ChatEffortOption, ChatModel } from '@shared/chat'
import type { ProviderStatus } from '@shared/types'
import { jsonProcess, run, sendJson } from '../process'

export const validModel = (id: unknown): id is string => typeof id === 'string' && /^[a-z0-9][a-z0-9._[\]-]{0,99}$/i.test(id)
export const validEffort = (id: unknown): id is string => typeof id === 'string' && /^(?:none|minimal|low|medium|high|xhigh|max|ultra|persistent)$/i.test(id)

const EFFORT_LABELS: Record<string, string> = { none: 'None', minimal: 'Minimal', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max', ultra: 'Ultra', persistent: 'Persistent' }
export const formatEffort = (id: string, description = ''): ChatEffortOption => ({ id, name: EFFORT_LABELS[id.toLowerCase()] ?? id, description })

type Other = Exclude<AgentId, 'claude'>
const TOOLS: Record<Other, { file: string; status: string[]; ready: RegExp; missing: string; connected: string; signedOut: string; hint: string }> = {
  antigravity: {
    file: 'agy', status: ['login', '--status'], ready: /^/, missing: 'Install Antigravity CLI (“agy”) to use Antigravity.', connected: 'Connected to Antigravity.',
    signedOut: 'Antigravity is not signed in. Connect your account or run “agy login” in Terminal.', hint: 'Antigravity is not signed in. Connect Antigravity or run “agy login” in Terminal, then check again.',
  },
  chatgpt: {
    file: 'codex', status: ['login', 'status'], ready: /logged in using chatgpt/i, missing: 'Install Codex CLI (“codex”) to use ChatGPT.', connected: 'Connected with ChatGPT.',
    signedOut: 'Codex is not signed in with ChatGPT. Connect your account or run “codex login” in Terminal.', hint: 'Install Codex CLI and run “codex login” in Terminal with your ChatGPT account, then check again.',
  },
}
const toolFor = (agent: AgentId) => TOOLS[agent as Other] ?? null

export async function providerStatus(agent: AgentId): Promise<ProviderStatus> {
  const tool = toolFor(agent)
  if (!tool) return { agent, state: 'error', message: 'Unknown provider' }
  const { ok, missing, stdout, stderr } = await run(tool.file, tool.status, 10_000)
  const out = `${stdout}\n${stderr}`.trim()
  if (missing) return { agent, state: 'missing', message: tool.missing }
  return ok && tool.ready.test(out) ? { agent, state: 'ready', message: out || tool.connected } : { agent, state: 'signed-out', message: tool.signedOut }
}

const connecting = new Map<AgentId, Promise<ProviderStatus>>()

export function connectProvider(agent: AgentId): Promise<ProviderStatus> {
  const tool = toolFor(agent)
  if (!tool) return providerStatus(agent)
  const job = connecting.get(agent) ?? run(tool.file, ['login'], 180_000).then(({ ok, missing, stderr, error }) => {
    if (missing) throw new Error(`Install ${tool.file} CLI first.`)
    if (/timed out/i.test(error)) throw new Error(`${tool.file} login timed out. Complete sign-in in your browser and try again.`)
    if (!ok) throw new Error(stderr.trim().slice(-1_000) || `${tool.file} sign-in did not complete.`)
    return providerStatus(agent)
  }).finally(() => connecting.delete(agent))
  connecting.set(agent, job)
  return job
}

const list = (value: unknown): any[] => (Array.isArray(value) ? value : [])
/** Codex's cache and its app server name the same things differently. */
function codexModel(id: string, name: string | undefined, description: string | undefined, efforts: { id: unknown; description?: string }[], defaultEffort: unknown, isDefault = false): ChatModel {
  const known = efforts.flatMap((e) => (validEffort(e.id) ? [formatEffort(e.id, e.description || '')] : []))
  return { id, name: name || id, description: description || '', ...(known.length && { efforts: known }), ...(validEffort(defaultEffort) && { defaultEffort }), ...(isDefault && { isDefault }) }
}

function codexFromCache(): ChatModel[] {
  try {
    return list(JSON.parse(readFileSync(join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'models_cache.json'), 'utf8'))?.models)
      .filter((m) => validModel(m.slug) && m.visibility === 'list')
      .map((m) => codexModel(m.slug, m.display_name, m.description, list(m.supported_reasoning_levels).map((e) => ({ id: e?.effort, description: e?.description })), m.default_reasoning_level))
  } catch {
    return [] // Codex fills its cache after the first run.
  }
}

const codexFromAppServer = (): Promise<ChatModel[]> => askTool('codex', ['app-server'], homedir(), 10_000, codexRequests('model/list', {}), (message) => (message.id !== 2 ? undefined
  : list(message.result?.data).filter((m) => !m?.hidden && validModel(m?.model ?? m?.id)).map((m) => codexModel(m.model ?? m.id, m.displayName, m.description,
    list(m.supportedReasoningEfforts).map((e) => ({ id: e?.reasoningEffort, description: e?.description })), m.defaultReasoningEffort, m.isDefault === true)))).then((models) => models ?? [])

/** What Codex's app server has to be told before it answers one question. Its answer has id 2. */
export const codexRequests = (method: string, params?: object): object[] =>
  [{ id: 1, method: 'initialize', params: { clientInfo: { name: 'buildlog', version: '1' } } }, { method: 'initialized' }, { id: 2, method, params }]

/** Runs a tool until `pick` finds the answer in what it prints. */
export const askTool = <T>(file: string, args: string[], cwd: string, timeout: number, messages: object[], pick: (message: any) => T | undefined): Promise<T | null> => new Promise((resolve) => {
  const finish = (answer: T | null) => {
    clearTimeout(timer)
    resolve(answer)
    child.kill()
  }
  const child = jsonProcess(file, args, cwd, (message) => {
    const answer = pick(message)
    if (answer !== undefined) finish(answer)
  }, () => finish(null))
  const timer = setTimeout(() => finish(null), timeout)
  if (messages.length) sendJson(child, ...messages)
  else child.stdin.end()
})

export async function providerModels(agent: AgentId): Promise<ChatModel[]> {
  const tool = toolFor(agent)
  if (!tool) throw new Error('Unknown provider')
  const { ok, stdout, stderr } = await run(tool.file, agent === 'antigravity' ? ['models'] : tool.status, 20_000)
  const out = `${stdout}\n${stderr}`
  if (!ok || !tool.ready.test(out)) throw new Error(tool.hint)
  if (agent === 'antigravity') {
    const models = out.split(/\r?\n/).flatMap((line) => {
      const [id, name, description = ''] = line.trim().split('\t')
      return validModel(id) && name ? [{ id, name, description }] : []
    })
    if (!models.length) throw new Error(tool.hint)
    return models
  }
  const cached = codexFromCache()
  const models = cached.length ? cached : await codexFromAppServer()
  return models.length ? models : [{ id: 'default', name: 'Codex default', description: 'Uses your Codex settings' }]
}
