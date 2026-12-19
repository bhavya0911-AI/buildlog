import { appendFileSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Store } from '../src/main/db'
import { SyncEngine } from '../src/main/sync/engine'
import { findRoots } from '../src/main/sync/discover'
import { append, FakeTranscript, shopSession, tempDir } from './transcript'

let dir: string
let root: string
let store: Store
let engine: SyncEngine

const newEngine = (extra = {}) => new SyncEngine(store, { home: dir, env: {}, autoSync: false, ...extra })
const everything = (id: string) => store.entries(id).map((e) => ({ ...e, detail: store.entry(id, e.id) }))

beforeEach(() => {
  dir = tempDir()
  root = join(dir, '.claude')
  store = new Store(join(dir, 'test.db'))
  engine = newEngine()
})
afterEach(() => {
  engine.stop()
  store.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('importing', () => {
  it('turns a transcript into one entry per request, in order', async () => {
    const t = shopSession()
    t.save(root)
    await engine.scan()
    const [project] = store.projects()
    expect(project).toMatchObject({ name: 'shop', path: '/work/shop' })
    expect(project!.sessions[0]).toMatchObject({ title: 'Shop checkout', promptCount: 4, fileCount: 3 })
    const entries = store.entries(t.sessionId)
    expect(entries.map((e) => e.seq)).toEqual([1, 2, 3, 4])
    expect(entries.map((e) => e.types[0])).toEqual(['feature', 'fix', 'ui', 'discussion'])
    expect(entries[0]!.prompt).toBe('Add a checkout page with a coupon field')
  })

  it('links a failed command to the run that fixed it, and proves file changes', async () => {
    const t = shopSession()
    t.save(root)
    await engine.scan()
    const first = store.entries(t.sessionId)[0]!
    const detail = store.entry(t.sessionId, first.id)!
    const builds = detail.activities.filter((a) => a.title === 'npm run build')
    expect(builds.map((b) => b.outcome)).toEqual(['error', 'ok'])
    expect(builds[0]!.resolvedBy).toBe(builds[1]!.id)
    expect(first.unresolvedErrorCount).toBe(0)
    expect(detail.files.map((f) => f.evidence)).toEqual(['verified', 'verified'])
    expect(detail.files[1]!.patch).toContain('+<input name="coupon" type="text" />')
    expect(detail.points.map((p) => p.kind).sort()).toEqual(['decision', 'feature', 'fix'])
  })

  it('gives the same result however the file is cut up while it grows', async () => {
    const t = shopSession()
    const whole = t.text()
    const path = t.save(root)
    await engine.scan()
    const expected = everything(t.sessionId)

    const other = new Store(join(dir, 'pieces.db'))
    const pieces = new SyncEngine(other, { home: dir, env: {}, autoSync: false })
    const bytes = Buffer.from(whole)
    // Uneven steps, so that reads stop in the middle of records and characters.
    for (let end = 777; ; end += 777) {
      writeFileSync(path, bytes.subarray(0, Math.min(end, bytes.length)))
      await pieces.scan()
      if (end >= bytes.length) break
    }
    const actual = other.entries(t.sessionId).map((e) => ({ ...e, detail: other.entry(t.sessionId, e.id) }))
    expect(actual).toEqual(expected)
    pieces.stop()
    other.close()
  })

  it('does not duplicate anything when synced again and again', async () => {
    const t = shopSession()
    t.save(root)
    await engine.scan()
    const before = everything(t.sessionId)
    await engine.scan()
    await engine.scan([t.sessionId])
    await newEngine().scan()
    expect(everything(t.sessionId)).toEqual(before)
    expect(store.info()).toMatchObject({ sessionCount: 1, entryCount: 4 })
  })

  it('adds new work to the request it belongs to', async () => {
    const t = shopSession()
    const path = t.save(root)
    await engine.scan()
    const done = t.records.length
    t.ask('Now add a receipt page')
    t.write('/work/shop/src/Receipt.tsx', 'export const Receipt = () => null\n')
    append(path, t.records.slice(done))
    await engine.scan()
    expect(store.entries(t.sessionId, true).at(-1)).toMatchObject({ seq: 5, status: 'working', fileCount: 1 })
    const more = t.records.length
    t.say('The receipt page is added.')
    append(path, t.records.slice(more))
    await engine.scan()
    expect(store.entries(t.sessionId, true).at(-1)).toMatchObject({ seq: 5, status: 'done', summary: 'The receipt page is added.' })
    expect(store.entries(t.sessionId)).toHaveLength(5)
  })
})

describe('transcripts that misbehave', () => {
  it('survives broken lines, odd records and line separators inside text', async () => {
    const t = new FakeTranscript()
    t.ask('First line second line third')
    t.say('Done with it.')
    const path = t.save(root)
    appendFileSync(path, 'not json at all\n{"type":"user","message":null}\n{"type":"brand-new-kind","x":1}\n[1,2]\nnull\n\n')
    const more = t.records.length
    t.ask('Second request')
    t.say('Also done.')
    append(path, t.records.slice(more))
    await engine.scan()
    expect(store.entries(t.sessionId).map((e) => e.prompt)).toEqual(['First line second line third', 'Second request'])
    expect(engine.status().errors).toEqual([])
  })

  it('waits for a record that is still being written', async () => {
    const t = new FakeTranscript()
    t.ask('Half written')
    t.say('Finished.')
    const bytes = Buffer.from(t.text())
    const path = t.save(root)
    writeFileSync(path, bytes.subarray(0, bytes.length - 40))
    await engine.scan()
    expect(store.entries(t.sessionId)[0]!.summary).toBe('')
    writeFileSync(path, bytes)
    await engine.scan()
    expect(store.entries(t.sessionId)[0]!.summary).toBe('Finished.')
    expect(store.entries(t.sessionId)).toHaveLength(1)
  })

  it('keeps everything when Claude Code deletes the transcript, and picks it up if it returns', async () => {
    const t = shopSession()
    const path = t.save(root)
    await engine.scan()
    const before = everything(t.sessionId)
    renameSync(path, join(dir, 'hidden'))
    await engine.scan()
    expect(store.session(t.sessionId)!.syncState).toBe('archived')
    expect(everything(t.sessionId)).toEqual(before)
    renameSync(join(dir, 'hidden'), path)
    await engine.scan()
    expect(store.session(t.sessionId)!.syncState).not.toBe('archived')
  })

  it('does not archive sessions when the whole data folder is unreachable', async () => {
    const t = shopSession()
    t.save(root)
    await engine.scan()
    renameSync(root, join(dir, 'away'))
    await engine.scan()
    expect(store.entries(t.sessionId)).toHaveLength(4)
  })

  it('keeps earlier requests when the transcript is rewritten shorter', async () => {
    const t = shopSession()
    const path = t.save(root)
    await engine.scan()
    const cut = t.records.findIndex((r) => r.message?.content === 'Make the pay button green and rounder')
    writeFileSync(path, t.text(t.records.slice(cut)))
    await engine.scan()
    const prompts = store.entries(t.sessionId).map((e) => e.prompt)
    expect(prompts).toHaveLength(4)
    expect(prompts[0]).toBe('Add a checkout page with a coupon field')
    expect(new Set(store.entries(t.sessionId).map((e) => e.seq)).size).toBe(4)
  })

  it('never writes to the transcript', async () => {
    const t = shopSession()
    const path = t.save(root)
    const before = { text: readFileSync(path, 'utf8'), mtime: statSync(path).mtimeMs }
    await engine.scan()
    await engine.scan([t.sessionId])
    expect({ text: readFileSync(path, 'utf8'), mtime: statSync(path).mtimeMs }).toEqual(before)
  })
})

describe('what counts as a request', () => {
  it('ignores messages the user did not write', async () => {
    const t = new FakeTranscript()
    t.ask('Real request')
    t.ask('<task-notification>a job finished</task-notification>', { origin: { kind: 'task-notification' } })
    t.ask('Injected context', { isMeta: true })
    t.ask('Summary of the conversation so far', { isCompactSummary: true })
    t.say('Done.')
    t.save(root)
    await engine.scan()
    expect(store.entries(t.sessionId).map((e) => e.prompt)).toEqual(['Real request'])
  })

  it('records messages sent while Claude was working, and interruptions', async () => {
    const t = new FakeTranscript()
    t.ask('Build the thing')
    t.bash('npm run build', 'ok')
    t.queue('Also make it blue')
    t.say('Built, and blue.')
    t.ask('Start over')
    t.ask('[Request interrupted by user]')
    t.save(root)
    await engine.scan()
    const entries = store.entries(t.sessionId)
    expect(entries.map((e) => [e.prompt, e.queued, e.status])).toEqual([
      ['Build the thing', false, 'done'],
      ['Also make it blue', true, 'done'],
      ['Start over', false, 'interrupted'],
    ])
  })

  it('marks files changed by shell commands as inferred', async () => {
    const t = new FakeTranscript()
    t.ask('Write the notes')
    t.bash("cat > notes.md <<'EOF'\nhello\nEOF")
    t.bash('rm old.md')
    t.say('Notes written.')
    t.save(root)
    await engine.scan()
    const entry = store.entries(t.sessionId)[0]!
    const files = store.entry(t.sessionId, entry.id)!.files
    expect(files.map((f) => [f.displayPath, f.kind, f.evidence])).toEqual([['notes.md', 'created', 'inferred'], ['old.md', 'deleted', 'inferred']])
  })

  it('adds work done by subagents to the request that started them', async () => {
    const t = new FakeTranscript()
    t.ask('Refactor with a helper')
    t.call('Agent', { description: 'Tidy utils', subagent_type: 'general-purpose' }, { output: 'done', data: { agentId: 'helper1', status: 'completed' } })
    t.say('Refactored.')
    const path = t.save(root)
    const agent = new FakeTranscript(t.sessionId)
    agent.ask('Tidy utils', { isSidechain: true, agentId: 'helper1' })
    agent.write('/work/shop/src/utils.ts', 'export {}\n')
    const agentPath = join(path.replace(/\.jsonl$/, ''), 'subagents', 'agent-helper1.jsonl')
    mkdirSync(dirname(agentPath), { recursive: true })
    writeFileSync(agentPath, agent.text())
    await engine.scan()
    const entries = store.entries(t.sessionId)
    expect(entries).toHaveLength(1)
    expect(store.entry(t.sessionId, entries[0]!.id)!.files).toMatchObject([{ displayPath: 'src/utils.ts', agentId: 'helper1', evidence: 'verified' }])
    await engine.scan([t.sessionId])
    expect(store.entry(t.sessionId, entries[0]!.id)!.files).toHaveLength(1)
  })
})

describe('finding Claude Code', () => {
  it('uses CLAUDE_CONFIG_DIR, the home folder and folders the user added', () => {
    const custom = join(dir, 'custom')
    const extra = join(dir, 'extra')
    for (const folder of [custom, extra, root]) mkdirSync(join(folder, 'projects'), { recursive: true })
    const paths = findRoots({ home: dir, env: { CLAUDE_CONFIG_DIR: custom }, extra: [join(extra, 'projects'), extra] }).map((r) => r.path)
    expect(paths).toContain(custom)
    expect(paths).toContain(extra)
    expect(new Set(paths).size).toBe(paths.length)
  })

  it('notices a change by itself', async () => {
    const t = shopSession()
    const path = t.save(root)
    const changed: string[][] = []
    engine = newEngine({ autoSync: true, onChanged: (ids: string[]) => changed.push(ids) })
    await engine.start()
    await engine.scan()
    const from = t.records.length
    t.ask('One more thing')
    append(path, t.records.slice(from))
    await expect.poll(() => store.entries(t.sessionId).length, { timeout: 5_000 }).toBe(5)
    expect(changed.flat()).toContain(t.sessionId)
  })
})
