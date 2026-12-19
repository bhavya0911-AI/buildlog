#!/usr/bin/env node
// Stands in for Claude Code in chat mode. It speaks the same stream-json, and writes what it was told to FAKE_LOG.
import { appendFileSync } from 'node:fs'
import { createInterface } from 'node:readline'

const log = (entry) => process.env.FAKE_LOG && appendFileSync(process.env.FAKE_LOG, `${JSON.stringify(entry)}\n`)
const out = (event) => process.stdout.write(`${JSON.stringify(event)}\n`)
const args = process.argv.slice(2)
log({ args, cwd: process.cwd() })
const session = args[args.indexOf('--session-id') + 1] ?? args[args.indexOf('--resume') + 1]
const mode = args[args.indexOf('--permission-mode') + 1]
let waiting = null
let n = 0
const id = () => `msg_${++n}`

const say = (text) => {
  const message = id()
  out({ type: 'stream_event', event: { type: 'message_start', message: { id: message } }, parent_tool_use_id: null })
  out({ type: 'stream_event', event: { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }, parent_tool_use_id: null })
  for (const piece of text.match(/.{1,6}/gs) ?? []) out({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: piece } }, parent_tool_use_id: null })
  out({ type: 'assistant', message: { id: message, model: 'claude-opus-5-5', usage: { input_tokens: 2, cache_creation_input_tokens: 998, cache_read_input_tokens: 20_000, output_tokens: 500 }, content: [{ type: 'text', text }] }, parent_tool_use_id: null })
  out({ type: 'stream_event', event: { type: 'content_block_stop', index: 0 }, parent_tool_use_id: null })
}
const ask = (tool, input, extra = {}) => new Promise((done) => {
  const use = `toolu_${++n}`
  out({ type: 'assistant', message: { id: id(), content: [{ type: 'tool_use', id: use, name: tool, input }] }, parent_tool_use_id: null })
  const request = `req_${n}`
  waiting = { request, done: (response) => done({ use, response }) }
  out({ type: 'control_request', request_id: request, request: { subtype: 'can_use_tool', tool_name: tool, input, tool_use_id: use, ...extra } })
})
const result = (use, content, toolUseResult, error = false) => out({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: use, content, is_error: error }] }, tool_use_result: toolUseResult, parent_tool_use_id: null })
const finish = (text, subtype = 'success') => out({ type: 'result', subtype, is_error: subtype !== 'success', result: text, session_id: session })

async function turn(prompt) {
  out({ type: 'system', subtype: 'init', session_id: session, permissionMode: mode === 'auto' && process.env.FAKE_NO_AUTO ? 'default' : mode, model: 'fake' })
  if (prompt.startsWith('edit')) {
    say('I will change the name.')
    const { use, response } = await ask('Edit', { file_path: `${process.cwd()}/src/name.ts`, old_string: 'Potluck', new_string: 'Dinner' }, { permission_suggestions: [{ type: 'setMode', mode: 'acceptEdits', destination: 'localSettings' }] })
    if (response.behavior === 'allow') {
      result(use, 'The file was updated', { filePath: `${process.cwd()}/src/name.ts`, structuredPatch: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ['-Potluck', '+Dinner'] }] })
      say('Renamed it to Dinner.')
    } else {
      result(use, "The user doesn't want to proceed with this tool use.", undefined, true)
      say('I left it as it is.')
    }
    return finish('done')
  }
  if (prompt.startsWith('question')) {
    const { use, response } = await ask('AskUserQuestion', { questions: [{ question: 'Tea or coffee?', header: 'Drink', multiSelect: false, options: [{ label: 'Tea', description: 'Hot' }, { label: 'Coffee', description: 'Strong' }] }] })
    result(use, 'answered', { answers: response.updatedInput.answers })
    say(`You picked ${response.updatedInput.answers['Tea or coffee?']}.`)
    return finish('done')
  }
  if (prompt.startsWith('stop')) {
    await ask('Bash', { command: 'sleep 100', description: 'Wait a long time' })
    return
  }
  if (prompt.startsWith('secret')) {
    say('Your key is sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789 and nothing else.')
    return finish('done')
  }
  if (prompt.startsWith('/cost')) return finish('Total cost: $0.00')
  if (prompt.startsWith('crash')) process.exit(3)
  if (prompt.startsWith('limits')) out({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', rateLimitType: 'five_hour', resetsAt: 1_800_000_000, unifiedWindows: { five_hour: { utilization: 0.25, resetsAt: 1_800_000_000 }, seven_day: { utilization: 0.6, resetsAt: 1_800_400_000 }, someday: { utilization: 0.1, resetsAt: 1 } } } })
  say(`You said: ${prompt}`)
  finish('done')
}

createInterface({ input: process.stdin }).on('line', (line) => {
  const message = JSON.parse(line)
  log({ got: message })
  if (message.type === 'control_request' && message.request.subtype === 'initialize') {
    out({ type: 'control_response', response: { subtype: 'success', request_id: message.request_id, response: { models: [{ value: 'default', displayName: 'Default' }, { value: 'opus', displayName: 'Opus 9', description: 'Big' }, { value: 'old', displayName: 'Old', overflow: true }] } } })
  } else if (message.type === 'control_request' && message.request.subtype === 'get_context_usage') {
    if (process.env.FAKE_OLD) return out({ type: 'control_response', response: { subtype: 'error', request_id: message.request_id, error: 'Unsupported control request subtype' } })
    const categories = [
      { name: 'System prompt', tokens: 3_000, kind: 'used' }, { name: 'System tools', tokens: 8_000, kind: 'used' }, { name: 'MCP tools (deferred)', tokens: 9_000, kind: 'deferred' },
      { name: 'Skills', tokens: 0, kind: 'used' }, { name: 'Messages', tokens: 11_000, kind: 'used' }, { name: 'Autocompact buffer', tokens: 33_000, kind: 'buffer' }, { name: 'Free space', tokens: 945_000, kind: 'free' },
    ]
    out({ type: 'control_response', response: { subtype: 'success', request_id: message.request_id, response: { categories, totalTokens: 22_000, maxTokens: 1_000_000, rawMaxTokens: 1_000_000, autoCompactThreshold: 967_000, isAutoCompactEnabled: true, model: 'claude-opus-5-5[1m]' } } })
  } else if (message.type === 'control_request' && message.request.subtype === 'interrupt') {
    out({ type: 'control_response', response: { subtype: 'success', request_id: message.request_id, response: {} } })
    if (waiting) out({ type: 'control_cancel_request', request_id: waiting.request })
    waiting = null
    out({ type: 'result', subtype: 'error_during_execution', is_error: true, session_id: session })
  } else if (message.type === 'control_response' && waiting?.request === message.response.request_id) {
    const w = waiting
    waiting = null
    w.done(message.response.response)
  } else if (message.type === 'user') {
    const text = message.message.content.find((b) => b.type === 'text')?.text ?? ''
    void turn(text)
  }
}).on('close', () => process.exit(0))
