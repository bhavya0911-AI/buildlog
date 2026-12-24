import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach } from 'vitest'
import { Store } from '../src/main/db'
import { SyncEngine } from '../src/main/sync/engine'
import type { SessionSummary } from '../src/shared/types'
import { FakeTranscript, tempDir } from './transcript'

/** A home folder of its own for each test, with Claude Code's data in `root`, and Buildlog's database and sync next to it. */
export let dir: string
export let root: string
export let store: Store
export let engine: SyncEngine

export const newEngine = (extra = {}, on = store) => new SyncEngine(on, { home: dir, env: {}, autoSync: false, ...extra })
export function reopen(): void {
  store.close()
  store = new Store(join(dir, 'test.db'))
}
export function useHome(ready?: () => unknown): void {
  beforeEach(async () => {
    dir = tempDir()
    root = join(dir, '.claude')
    store = new Store(join(dir, 'test.db'))
    engine = newEngine()
    await ready?.()
  })
  afterEach(() => {
    engine.stop()
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })
}

/** Saves transcripts where Claude Code keeps them, and reads them. */
export async function load(...all: FakeTranscript[]): Promise<SessionSummary> {
  for (const t of all) t.save(root)
  await engine.scan()
  return store.session(all[0]!.sessionId)!
}
export const project = (id: string) => store.projects().find((p) => p.id === id)!
export function put(path: string, content: unknown): string {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, typeof content === 'string' ? content : JSON.stringify(content))
  return path
}
/** The transcript of a helper agent, next to the session that started it. */
export function helper(t: FakeTranscript, work: (agent: FakeTranscript, mark: object) => void): string {
  const agent = new FakeTranscript(t.sessionId)
  work(agent, { isSidechain: true, agentId: 'helper1' })
  return put(join(t.save(root).replace(/\.jsonl$/, ''), 'subagents', 'agent-helper1.jsonl'), agent.text())
}
export const startHelper = (t: FakeTranscript) => t.call('Agent', { description: 'Tidy utils', subagent_type: 'general-purpose' }, { output: 'done', data: { agentId: 'helper1', status: 'completed' } })
