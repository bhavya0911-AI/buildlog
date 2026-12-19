import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Store } from '../src/main/db'
import { SyncEngine } from '../src/main/sync/engine'
import { FakeTranscript, tempDir } from './transcript'

let dir: string
let root: string
let store: Store
let engine: SyncEngine

beforeEach(() => {
  dir = tempDir()
  root = join(dir, '.claude')
  store = new Store(join(dir, 'test.db'))
  engine = new SyncEngine(store, { home: dir, env: {}, autoSync: false })
})
afterEach(() => {
  engine.stop()
  store.close()
  rmSync(dir, { recursive: true, force: true })
})

const ask = (t: FakeTranscript, text: string) => {
  const id = t.ask(text)
  t.say(`${text}, done.`)
  return id
}
const rewound = (t: FakeTranscript) => store.entries(t.sessionId, false).filter((e) => e.rewound).map((e) => e.prompt)

describe('rewinding', () => {
  it('marks what was undone and not what came after, however the session is read', async () => {
    const t = new FakeTranscript()
    ask(t, 'one')
    const cut = ask(t, 'two')
    ask(t, 'three')
    t.records.push({ type: 'last-prompt', rewound: true, cutUuid: cut, sessionId: t.sessionId })
    ask(t, 'four')
    t.save(root)
    await engine.scan()
    expect(rewound(t)).toEqual(['two', 'three'])
    ask(t, 'five')
    t.save(root)
    await engine.scan()
    expect(rewound(t)).toEqual(['two', 'three'])
  })

  it('corrects what an older version saved, and keeps requests only Buildlog still has', async () => {
    const t = new FakeTranscript()
    ask(t, 'gone')
    ask(t, 'gone too')
    t.save(root)
    await engine.scan()
    // Claude Code shortened the transcript, and the session went on.
    t.records = []
    const cut = ask(t, 'two')
    t.records.push({ type: 'last-prompt', rewound: true, cutUuid: cut, sessionId: t.sessionId })
    ask(t, 'three')
    t.save(root)
    await engine.scan()
    store.db.exec('UPDATE sessions SET parser = 2; UPDATE entries SET rewound = 1')
    store.db.exec("UPDATE entries SET rewound = 0 WHERE prompt LIKE 'gone%'")
    const search = () => store.search('gone').length
    expect(search()).toBeGreaterThan(0)
    await engine.scan()
    const all = store.entries(t.sessionId, false)
    expect(all.map((e) => e.prompt)).toEqual(['gone', 'gone too', 'two', 'three'])
    expect(all.map((e) => e.seq)).toEqual([1, 2, 3, 4])
    expect(rewound(t)).toEqual(['two'])
    expect(search()).toBeGreaterThan(0)
    ask(t, 'four')
    t.save(root)
    await engine.scan()
    expect(store.entries(t.sessionId, false).map((e) => e.seq)).toEqual([1, 2, 3, 4, 5])
    expect(rewound(t)).toEqual(['two'])
  })

  it('keeps the work of a helper agent whose own transcript is gone', async () => {
    const t = new FakeTranscript()
    t.ask('Tidy up')
    t.call('Agent', { description: 'Tidy utils', subagent_type: 'general-purpose' }, { output: 'done', data: { agentId: 'helper1', status: 'completed' } })
    t.say('Tidied.')
    const folder = t.save(root).replace(/\.jsonl$/, '')
    const agent = new FakeTranscript(t.sessionId)
    agent.ask('Tidy utils', { isSidechain: true, agentId: 'helper1' })
    agent.write('/work/shop/src/utils.ts', 'export {}\n')
    const path = join(folder, 'subagents', 'agent-helper1.jsonl')
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, agent.text())
    await engine.scan()
    const files = () => store.entries(t.sessionId, false)[0]!.files.map((f) => f.displayPath)
    expect(files()).toEqual(['src/utils.ts'])
    rmSync(folder, { recursive: true })
    store.db.exec('UPDATE sessions SET parser = 2')
    await engine.scan()
    expect(files()).toEqual(['src/utils.ts'])
  })
})
