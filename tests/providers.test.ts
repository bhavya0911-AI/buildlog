import { execFile } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { AntigravityAgent } from '../src/main/chat/antigravity'
import { CodexAgent } from '../src/main/chat/codex'
import { ChatManager } from '../src/main/chat/manager'
import { providerModels, providerStatus } from '../src/main/chat/providers'
import type { ChatOptions } from '../src/shared/chat'
import { dir, engine, put, store, useHome } from './home'

let chats: ChatManager
const options: ChatOptions = { mode: 'auto', model: 'gpt-6.3-astra' }
const place = () => ({ cwd: dir, projectId: dir })
const manager = () => new ChatManager({ chatgpt: new CodexAgent(store), antigravity: new AntigravityAgent() }, () => {})
const original = { PATH: process.env.PATH, CODEX_HOME: process.env.CODEX_HOME }
/** Puts a stand-in for a command line tool first on the PATH. */
const cli = (name: string, code: string) => new Promise<void>((resolve, reject) => execFile('/bin/chmod', ['700', put(join(dir, name), `#!/usr/bin/env node\n${code}`)], {}, (e) => (e ? reject(e) : resolve())))
const codexSays = (id: string, text: string, usage: object) => [{ type: 'thread.started', thread_id: id }, { type: 'item.completed', item: { type: 'agent_message', id: 'one', text } }, { type: 'turn.completed', usage }].map((e) => `console.log(${JSON.stringify(JSON.stringify(e))})`).join('\n')
async function completed(turn = 0, status: 'done' | 'failed' = 'done') {
  const now = () => chats.list()[0]?.turns[turn]?.status
  for (const end = Date.now() + 5_000; now() === 'working' && Date.now() < end;) await new Promise((r) => setTimeout(r, 20))
  expect(now()).toBe(status)
}

useHome()
beforeEach(() => {
  process.env.PATH = `${dir}:${original.PATH}`
  process.env.CODEX_HOME = dir
  chats = manager()
})
afterEach(() => {
  chats.closeAll()
  for (const [key, value] of Object.entries(original)) if (value === undefined) delete process.env[key]; else process.env[key] = value
})

it('reads the models, reasoning efforts and sign-in of each provider', async () => {
  await cli('agy', "if (process.argv.includes('--status')) process.exit(0); console.log('Fetching models...\\ngemini-high\\tGemini High')")
  await cli('codex', "console.error('Logged in using ChatGPT')")
  put(join(dir, 'models_cache.json'), { models: [{ slug: 'gpt-new', visibility: 'list' }, { slug: 'hidden', visibility: 'hide' }, {
    slug: 'gpt-6.3-astra', display_name: 'GPT-6.3-Astra', description: 'Intuitive model', visibility: 'list', default_reasoning_level: 'medium', supported_reasoning_levels: [{ effort: 'low', description: 'Fast' }, { effort: 'medium', description: 'Balanced' }],
  }] })
  expect(await providerModels('antigravity')).toEqual([{ id: 'gemini-high', name: 'Gemini High', description: '' }])
  expect(await providerModels('chatgpt')).toEqual([{ id: 'gpt-new', name: 'gpt-new', description: '' }, {
    id: 'gpt-6.3-astra', name: 'GPT-6.3-Astra', description: 'Intuitive model', defaultEffort: 'medium', efforts: [{ id: 'low', name: 'Low', description: 'Fast' }, { id: 'medium', name: 'Medium', description: 'Balanced' }],
  }])
  expect(await providerStatus('antigravity')).toMatchObject({ agent: 'antigravity', state: 'ready' })
  await cli('agy', 'process.exit(1)')
  expect(await providerStatus('antigravity')).toMatchObject({ state: 'signed-out' })
})

it('stores Codex replies, prices cached tokens once, and resumes by native ID with the effort and sandbox picked', async () => {
  await cli('codex', `
    const prompt = require('fs').readFileSync(0, 'utf8')
    const args = process.argv.slice(2).join(' ')
    const wanted = prompt === 'again' ? ['resume native-id', '-c model_reasoning_effort=xhigh'] : ['--sandbox read-only']
    if (!['--model gpt-6.3-astra', ...wanted].every((part) => args.includes(part))) process.exit(1)
    ${codexSays('native-id', 'reply', { input_tokens: 100, cached_input_tokens: 25, output_tokens: 10 })}`)
  const id = chats.create(place(), 'first', [], { ...options, mode: 'ask' }, 'chatgpt')
  await completed()
  expect(store.codexThread(id)).toBe('native-id')
  expect(store.usage()[0]?.tokens).toMatchObject({ read: 75, reused: 25, written: 10, pricedTokens: 110 })
  chats.closeAll()
  chats = manager()
  await chats.send(id, 'again', [], { ...options, effort: 'xhigh' }, place(), 'chatgpt')
  await completed()
  expect(store.session(id)?.promptCount).toBe(2)
  mkdirSync(join(dir, '.claude'))
  await engine.scan()
  expect(store.session(id)?.syncState).not.toBe('archived')
})

it('sets the Antigravity mode, model and effort before sending, and never sends in a looser mode', async () => {
  await cli('agy', `
    if (process.argv.includes('--mode') || process.argv.includes('--effort')) process.exit(1)
    const set = {}, say = (message) => console.log(JSON.stringify(message))
    require('readline').createInterface({input:process.stdin}).on('line', line => {
      const {id,method,params} = JSON.parse(line)
      if (method === 'session/set_mode' && params.modeId === 'plan') return say({id, error:{code:-32000, message:'Plan mode unavailable'}})
      Object.assign(set, {'session/set_config_option': {effort:params.value}, 'session/set_mode': {mode:params.modeId}, 'session/set_model': {model:params.modelId}}[method])
      if (method === 'session/prompt') {
        if (params.sessionId !== 'native' || set.model !== 'gemini-high' || set.mode !== 'default' || set.effort !== 'high') process.exit(1)
        for (const text of ['Hi',' there']) say({method:'session/update', params:{update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text}}}})
      }
      say({id,result:{sessionId:'native',configOptions:[{id:'thinking',category:'thought_level',currentValue:'medium',options:[{value:'medium'},{value:'high'}]}]}})
    })`)
  const agent = new AntigravityAgent()
  chats = new ChatManager({ antigravity: agent }, () => {})
  const id = await agent.prepare(dir)
  chats.create(place(), 'hello', [], { mode: 'ask', model: 'gemini-high', effort: 'high' }, 'antigravity', id)
  await completed()
  await chats.send(id, 'switch to plan', [], { mode: 'plan', model: 'gemini-high' }, place(), 'antigravity')
  await completed(1, 'failed')
  expect(chats.list()[0]).toMatchObject({
    turns: [{ status: 'done', blocks: [{ text: 'Hi there' }] }, { status: 'failed', blocks: [{ type: 'note', tone: 'error', text: 'Plan mode unavailable' }] }],
    reasoning: { defaultEffort: 'medium', efforts: [{ id: 'medium' }, { id: 'high' }] },
  })
})
