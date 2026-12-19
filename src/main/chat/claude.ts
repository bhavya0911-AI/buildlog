import { spawn, type ChildProcess } from 'node:child_process'
import { realpathSync } from 'node:fs'
import type { ChatAnswer, ChatAsk, ChatMode, ChatModel, ChatOptions, ChatQuestion } from '@shared/chat'
import { readLimits, readTokens, windowFor, type ContextUse } from '@shared/usage'
import type { Agent, AgentEvent, AgentRun, AgentStart } from './agent'
import { finishStep, isQuiet, shortPath, stepFor } from './steps'

type Json = Record<string, any>

/** Claude Code's names for the modes. */
export const MODE_FLAGS: Record<ChatMode, string> = { ask: 'default', edits: 'acceptEdits', plan: 'plan', auto: 'auto' }
const MODE_NAMES: Record<string, string> = { default: 'Ask first', acceptEdits: 'Accept edits', plan: 'Plan', auto: 'Auto' }

/** Without these the chat cannot work, so an older Claude Code is asked to update. */
export const CHAT_FLAGS = ['--input-format', '--session-id', '--resume', '--fork-session', '--replay-user-messages', '--permission-mode', '--model']

/**
 * The installed Claude Code, signed in by you, with your own settings, tools and hooks. Sessions are saved where
 * Claude Code always saves them, so they also show up in its own apps.
 */
export function chatArgs(start: AgentStart): string[] {
  const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--replay-user-messages',
    '--permission-prompt-tool', 'stdio', '--permission-mode', MODE_FLAGS[start.options.mode], '--model', start.options.model]
  if (start.resume) args.push('--resume', start.resume)
  if (start.resume && start.fork) args.push('--fork-session')
  if (!start.resume || start.fork) args.push('--session-id', start.sessionId)
  return args
}

export class ClaudeAgent implements Agent {
  readonly id = 'claude' as const
  constructor(private readonly locate: () => Promise<{ path: string; env: NodeJS.ProcessEnv }>) {}

  async start(start: AgentStart, emit: (event: AgentEvent) => void): Promise<AgentRun> {
    const { path, env } = await this.locate()
    return new ClaudeRun(path, { ...env, ...start.env }, start, emit)
  }
}

interface Pending {
  toolUseId: string | null
  tool: string
  input: Json
  suggestions: Json[]
}

/** What Claude Code calls the conversation itself, next to its tools and instructions. */
const MESSAGES = 'Messages'
const largestFirst = (parts: ContextUse['parts']) => [...parts].sort((a, b) => b.tokens - a.tokens)
const QUIT_AFTER = 5_000
const STOP_AFTER = 8_000

class ClaudeRun implements AgentRun {
  private readonly child: ChildProcess
  private carry = ''
  private stderr = ''
  private requests = 0
  private options: ChatOptions
  private stopping: NodeJS.Timeout | null = null
  private closing = false
  private noted = false
  private inTurn = false
  private wroteText = false
  /** Where a message's streamed text is going: message id → key of the text block being written. */
  private writing = new Map<string, string>()
  private message = ''
  private calls = new Map<string, { name: string; input: Json; step: ReturnType<typeof stepFor> }>()
  private quiet = new Set<string>()
  private pending = new Map<string, Pending>()
  private context: ContextUse | null = null
  /** The question about the context window that is waiting for its answer. */
  private asking: string | null = null
  /** Claude reports paths from the real folder, without links such as /tmp in it. */
  private readonly cwd: string

  constructor(binary: string, env: NodeJS.ProcessEnv, start: AgentStart, private readonly emit: (event: AgentEvent) => void) {
    this.options = start.options
    this.cwd = (() => {
      try {
        return realpathSync.native(start.cwd)
      } catch {
        return start.cwd
      }
    })()
    this.child = spawn(binary, chatArgs(start), { cwd: start.cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, shell: process.platform === 'win32' && /\.(?:cmd|bat)$/i.test(binary) })
    this.child.stdout!.setEncoding('utf8').on('data', (chunk: string) => this.read(chunk))
    this.child.stderr!.setEncoding('utf8').on('data', (chunk: string) => (this.stderr = (this.stderr + chunk).slice(-4_000)))
    this.child.stdin!.on('error', () => { /* it ended; the exit says why */ })
    this.child.on('error', (error) => this.emit({ type: 'exit', error: error.message }))
    this.child.on('close', (code) => {
      if (this.stopping) clearTimeout(this.stopping)
      const problem = this.closing || code === 0 ? null : this.stderr.trim().split('\n').at(-1) || `Claude Code ended unexpectedly (code ${code}).`
      if (this.inTurn) this.emit({ type: 'done', outcome: this.stopping || this.closing ? 'stopped' : 'failed', error: problem, text: null })
      this.emit({ type: 'exit', error: problem })
    })
    this.write({ type: 'control_request', request_id: this.nextId(), request: { subtype: 'initialize' } })
  }

  get pid(): number | null {
    return this.child.pid ?? null
  }

  private nextId = () => `buildlog-${++this.requests}`

  private write(message: Json): void {
    if (this.child.stdin?.writable) this.child.stdin.write(`${JSON.stringify(message)}\n`)
  }

  send(id: string, prompt: string, images: { mediaType: string; data: string }[]): void {
    this.inTurn = true
    this.wroteText = false
    const content = [...images.map((image) => ({ type: 'image', source: { type: 'base64', media_type: image.mediaType, data: image.data } })), { type: 'text', text: prompt }]
    this.write({ type: 'user', uuid: id, message: { role: 'user', content }, parent_tool_use_id: null, session_id: '' })
  }

  stop(): void {
    if (!this.inTurn || this.stopping) return
    this.write({ type: 'control_request', request_id: this.nextId(), request: { subtype: 'interrupt' } })
    // A stuck process does not answer. Then it is ended, and the session continues next time.
    this.stopping = setTimeout(() => this.child.kill('SIGTERM'), STOP_AFTER)
  }

  setOptions(options: ChatOptions): void {
    if (options.mode !== this.options.mode) this.write({ type: 'control_request', request_id: this.nextId(), request: { subtype: 'set_permission_mode', mode: MODE_FLAGS[options.mode] } })
    if (options.model !== this.options.model) this.write({ type: 'control_request', request_id: this.nextId(), request: { subtype: 'set_model', model: options.model } })
    this.options = options
  }

  close(): void {
    this.closing = true
    this.child.stdin?.end()
    setTimeout(() => this.child.exitCode === null && this.child.kill('SIGTERM'), QUIT_AFTER).unref()
  }

  answer(key: string, answer: ChatAnswer): void {
    const pending = this.pending.get(key)
    if (!pending) return
    this.pending.delete(key)
    const allow = (more: Json = {}) => ({ behavior: 'allow', updatedInput: pending.input, ...more })
    const deny = (message: string) => ({ behavior: 'deny', message })
    let response: Json
    if (answer.kind === 'allow') {
      // "For this session" never reaches your settings files: every rule is kept to this session.
      const rules = pending.suggestions.length ? pending.suggestions : fallbackRule(pending.tool, pending.input)
      response = allow(answer.remember ? { updatedPermissions: rules.map((rule) => ({ ...rule, destination: 'session' })) } : {})
    } else if (answer.kind === 'answers') {
      response = allow({ updatedInput: { ...pending.input, answers: answer.answers } })
    } else if (answer.kind === 'plan') {
      response = answer.approve
        ? allow({ updatedPermissions: [{ type: 'setMode', mode: MODE_FLAGS[answer.mode && answer.mode !== 'plan' ? answer.mode : 'auto'], destination: 'session' }] })
        : deny(answer.feedback?.trim() ? `The user wants changes to the plan: ${answer.feedback.trim()}` : 'The user wants changes to the plan. Ask what to change.')
      if (answer.approve) this.options = { ...this.options, mode: answer.mode && answer.mode !== 'plan' ? answer.mode : 'auto' }
    } else {
      response = deny('The user said no to this. Do not try it another way; ask what they want instead.')
    }
    this.write({ type: 'control_response', response: { subtype: 'success', request_id: key, response } })
  }

  private read(chunk: string): void {
    this.carry += chunk
    const lines = this.carry.split('\n')
    this.carry = lines.pop()!
    for (const line of lines) {
      if (!line.trim()) continue
      let event: Json
      try {
        event = JSON.parse(line)
      } catch {
        continue
      }
      try {
        this.handle(event)
      } catch { /* one odd event should not end the chat */ }
    }
  }

  private turnStarted(): void {
    if (this.inTurn) return
    this.inTurn = true
    this.wroteText = false
    this.emit({ type: 'working' })
  }

  private handle(event: Json): void {
    // Subagents work out of sight. Their own step shows what they were asked to do.
    if (event.parent_tool_use_id) return
    switch (event.type) {
      case 'system':
        if (event.subtype === 'init' && !this.noted) {
          this.noted = true
          const wanted = MODE_FLAGS[this.options.mode]
          if (typeof event.permissionMode === 'string' && event.permissionMode !== wanted && MODE_NAMES[event.permissionMode]) {
            this.emit({ type: 'note', tone: 'info', text: `${MODE_NAMES[wanted]} is not available here, so Claude works in ${MODE_NAMES[event.permissionMode]} mode.` })
          }
        }
        return
      case 'stream_event':
        return this.stream(event.event ?? {})
      case 'assistant':
        return this.assistant(event.message ?? {})
      case 'user':
        return this.toolResults(event)
      case 'control_request':
        return this.request(event)
      case 'control_cancel_request':
        if (typeof event.request_id === 'string' && this.pending.delete(event.request_id)) this.emit({ type: 'withdrawn', key: event.request_id })
        return
      case 'rate_limit_event': {
        const limits = readLimits(event.rate_limit_info, Date.now())
        if (limits) this.emit({ type: 'limits', limits })
        return
      }
      case 'control_response': {
        if (this.asking && event.response?.request_id === this.asking) {
          this.asking = null
          return this.contextAnswer(event.response?.response)
        }
        const models = event.response?.response?.models
        if (Array.isArray(models)) this.emit({ type: 'models', models: readModels(models) })
        return
      }
      case 'result':
        return this.result(event)
    }
  }

  private stream(event: Json): void {
    if (event.type === 'message_start') {
      this.turnStarted()
      this.message = String(event.message?.id ?? '')
    } else if (event.type === 'content_block_start' && event.content_block?.type === 'text') {
      const key = `${this.message}:${event.index}`
      this.writing.set(this.message, key)
      this.emit({ type: 'text', key, text: String(event.content_block.text ?? ''), append: false })
      this.wroteText = true
    } else if (event.type === 'content_block_delta' && event.delta?.type === 'text_delta') {
      const key = `${this.message}:${event.index}`
      if (this.writing.get(this.message) === key) this.emit({ type: 'text', key, text: String(event.delta.text ?? ''), append: true })
    }
  }

  private assistant(message: Json): void {
    this.turnStarted()
    this.contextGrew(message)
    const id = String(message.id ?? '')
    for (const [index, block] of (Array.isArray(message.content) ? message.content : []).entries()) {
      if (block?.type === 'text' && typeof block.text === 'string' && block.text.trim()) {
        // The finished text replaces what was streamed, so nothing is lost or doubled.
        const key = this.writing.get(id) ?? `${id}:final${index}`
        this.writing.delete(id)
        this.emit({ type: 'text', key, text: block.text, append: false })
        this.wroteText = true
      } else if (block?.type === 'tool_use' && typeof block.id === 'string') {
        const input: Json = block.input && typeof block.input === 'object' ? block.input : {}
        const name = String(block.name)
        if (isQuiet(name, input)) {
          this.quiet.add(block.id)
          continue
        }
        const step = stepFor(name, input, this.cwd)
        this.calls.set(block.id, { name, input, step })
        this.emit({ type: 'step', key: block.id, step })
      }
    }
  }

  /** While Claude works, each reply says how much it had to read. Everything that is added is messages. */
  private contextGrew(message: Json): void {
    const tokens = readTokens(message.usage)
    const model = message.model
    const used = tokens ? tokens.read + tokens.reused + tokens.written : 0
    if (!used || typeof model !== 'string' || model === '<synthetic>') return
    const last = this.context
    const fixed = last?.parts.filter((p) => p.name !== MESSAGES) ?? []
    const parts = fixed.length ? largestFirst([...fixed, { name: MESSAGES, tokens: Math.max(0, used - fixed.reduce((n, p) => n + p.tokens, 0)) }]) : []
    this.context = { used, size: Math.max(used, last?.size ?? windowFor(model)), compactAt: last?.compactAt ?? null, parts, at: Date.now() }
    this.emit({ type: 'context', model, context: this.context })
  }

  /** Claude Code works this out itself. It is not a message to Claude. */
  private askContext(): void {
    this.asking = this.nextId()
    this.write({ type: 'control_request', request_id: this.asking, request: { subtype: 'get_context_usage' } })
  }

  private contextAnswer(answer: Json | undefined): void {
    // Older versions do not know the question. What each reply said is still shown.
    if (typeof answer?.totalTokens !== 'number' || typeof answer.maxTokens !== 'number' || !answer.maxTokens) return
    const parts = (Array.isArray(answer.categories) ? answer.categories : [])
      .filter((c: Json) => c?.kind === 'used' && typeof c.name === 'string' && c.tokens > 0)
      .map((c: Json) => ({ name: c.name as string, tokens: c.tokens as number }))
    const size = typeof answer.rawMaxTokens === 'number' && answer.rawMaxTokens > 0 ? answer.rawMaxTokens : answer.maxTokens
    const compactAt = answer.isAutoCompactEnabled === true && typeof answer.autoCompactThreshold === 'number' ? answer.autoCompactThreshold : null
    this.context = { used: answer.totalTokens, size, compactAt, parts: largestFirst(parts), at: Date.now() }
    this.emit({ type: 'context', model: String(answer.model ?? '').replace(/\[.*$/, ''), context: this.context })
  }

  private toolResults(event: Json): void {
    const content = event.message?.content
    if (!Array.isArray(content)) return
    for (const block of content) {
      if (block?.type !== 'tool_result' || typeof block.tool_use_id !== 'string') continue
      const call = this.calls.get(block.tool_use_id)
      if (!call) continue
      this.calls.delete(block.tool_use_id)
      this.emit({ type: 'step', key: block.tool_use_id, step: finishStep(call.step, call.name, call.input, block, event.tool_use_result, this.cwd) })
    }
  }

  private request(event: Json): void {
    const request = event.request ?? {}
    const key = String(event.request_id ?? '')
    if (request.subtype !== 'can_use_tool') {
      // Nothing else is supported yet. Saying so keeps Claude from waiting for ever.
      this.write({ type: 'control_response', response: { subtype: 'error', request_id: key, error: 'Buildlog does not support this request.' } })
      return
    }
    const tool = String(request.tool_name ?? '')
    const input: Json = request.input && typeof request.input === 'object' ? request.input : {}
    const toolUseId = typeof request.tool_use_id === 'string' ? request.tool_use_id : null
    this.pending.set(key, { toolUseId, tool, input, suggestions: Array.isArray(request.permission_suggestions) ? request.permission_suggestions : [] })
    this.emit({ type: 'ask', key, ask: askFor(tool, input, request, this.cwd), hides: toolUseId && this.calls.has(toolUseId) ? toolUseId : null })
  }

  private result(event: Json): void {
    if (this.stopping) clearTimeout(this.stopping)
    const stopped = this.stopping !== null || event.terminal_reason === 'aborted_streaming' || (event.subtype === 'error_during_execution' && /interrupt/i.test(String(event.errors ?? '')))
    this.stopping = null
    this.inTurn = false
    this.writing.clear()
    for (const key of this.pending.keys()) this.emit({ type: 'withdrawn', key })
    this.pending.clear()
    const failed = !stopped && (event.is_error || (event.subtype && event.subtype !== 'success'))
    const said = typeof event.result === 'string' && event.result.trim() ? event.result : null
    const error = failed ? (said ?? (Array.isArray(event.errors) && event.errors.length ? event.errors.join(' ') : 'Claude could not finish this.')) : null
    // Commands such as /cost answer only here.
    this.emit({ type: 'done', outcome: stopped ? 'stopped' : failed ? 'failed' : 'done', error: this.wroteText ? null : error, text: !failed && !this.wroteText ? said : null })
    if (!this.closing) this.askContext()
  }
}

function fallbackRule(tool: string, input: Json): Json[] {
  if (tool === 'Bash' && typeof input.command === 'string') return [{ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: input.command }], behavior: 'allow' }]
  if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(tool)) return [{ type: 'setMode', mode: 'acceptEdits' }]
  return [{ type: 'addRules', rules: [{ toolName: tool }], behavior: 'allow' }]
}

function askFor(tool: string, input: Json, request: Json, cwd: string): ChatAsk {
  if (tool === 'AskUserQuestion') {
    const questions: ChatQuestion[] = (Array.isArray(input.questions) ? input.questions : []).filter((q: Json) => typeof q?.question === 'string').map((q: Json) => ({
      question: q.question, header: String(q.header ?? ''), multiSelect: q.multiSelect === true,
      options: (Array.isArray(q.options) ? q.options : []).filter((o: Json) => typeof o?.label === 'string').map((o: Json) => ({ label: o.label, description: String(o.description ?? '') })),
    }))
    return { kind: 'question', questions }
  }
  if (tool === 'ExitPlanMode') return { kind: 'plan', plan: String(input.plan ?? '') }
  const why = typeof input.description === 'string' ? input.description : typeof request.description === 'string' && request.description !== input.file_path ? request.description : null
  if (tool === 'Bash' || tool === 'PowerShell') return { kind: 'tool', title: 'Allow Claude to run this command?', detail: String(input.command ?? ''), code: true, why, canRemember: true }
  const file = input.file_path ?? input.notebook_path
  if (typeof file === 'string') {
    const title = tool === 'Write' ? 'Allow Claude to write this file?' : tool === 'Read' ? 'Allow Claude to read this file?' : 'Allow Claude to edit this file?'
    return { kind: 'tool', title, detail: shortPath(file, cwd), code: true, why: null, canRemember: true }
  }
  const step = stepFor(tool, input, cwd)
  return { kind: 'tool', title: `Allow Claude to use ${step.kind === 'tool' ? step.detail : tool}?`, detail: step.kind === 'tool' ? JSON.stringify(input, null, 2).slice(0, 4_000) : `${step.label} ${step.detail}`, code: step.kind === 'tool', why, canRemember: true }
}

function readModels(list: Json[]): ChatModel[] {
  return list
    .filter((m) => typeof m?.value === 'string' && m.value !== 'default' && !m.overflow && typeof m.displayName === 'string')
    .map((m) => ({ id: m.value, name: m.displayName, description: String(m.description ?? '') }))
}
