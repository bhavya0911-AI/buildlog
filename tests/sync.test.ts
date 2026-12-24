import { appendFileSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Store } from '../src/main/db'
import { findRoots, findTranscripts, Seen } from '../src/main/sync/discover'
import { dir, engine, helper, load, newEngine, root, startHelper, store, useHome } from './home'
import { append, FakeTranscript, shopSession } from './transcript'

useHome()
const everything = (id: string, from = store) => from.entries(id).map((e) => ({ ...e, detail: from.entry(id, e.id) }))
const prompts = (t: FakeTranscript) => store.entries(t.sessionId).map((e) => e.prompt)

describe('importing', () => {
  it('turns a transcript into one entry per request, and proves what changed', async () => {
    const t = shopSession()
    const path = t.save(root)
    const file = () => [readFileSync(path, 'utf8'), statSync(path).mtimeMs]
    const untouched = file()
    await engine.scan()
    expect(store.projects()).toMatchObject([{ name: 'shop', path: '/work/shop', sessions: [{ title: 'Shop checkout', promptCount: 4, fileCount: 3 }] }])
    const entries = store.entries(t.sessionId)
    expect(entries.map((e) => [e.seq, e.types[0]])).toEqual([[1, 'feature'], [2, 'fix'], [3, 'ui'], [4, 'discussion']])
    expect(entries[0]).toMatchObject({ prompt: 'Add a checkout page with a coupon field', unresolvedErrorCount: 0 })

    const detail = store.entry(t.sessionId, entries[0]!.id)!
    const [failed, worked] = detail.activities.filter((a) => a.title === 'npm run build')
    expect([failed!.outcome, worked!.outcome, failed!.resolvedBy]).toEqual(['error', 'ok', worked!.id])
    expect(detail.files.map((f) => f.evidence)).toEqual(['verified', 'verified'])
    expect(detail.files[1]!.patch).toContain('+<input name="coupon" type="text" />')
    expect(detail.points.map((p) => p.kind).sort()).toEqual(['decision', 'feature', 'fix'])

    const before = everything(t.sessionId)
    await engine.scan()
    await engine.scan([t.sessionId])
    await newEngine().scan()
    expect(everything(t.sessionId)).toEqual(before)
    expect(store.info()).toMatchObject({ sessionCount: 1, entryCount: 4 })
    expect(file()).toEqual(untouched)
  })

  it('gives the same result however the file is cut up while it grows', async () => {
    const t = shopSession()
    await load(t)
    const other = new Store(join(dir, 'pieces.db'))
    const pieces = newEngine({}, other)
    const bytes = Buffer.from(t.text())
    // Uneven steps, so that reads stop in the middle of records and characters.
    for (let end = 777; end < bytes.length + 777; end += 777) {
      writeFileSync(join(root, 'projects/-work-shop', `${t.sessionId}.jsonl`), bytes.subarray(0, end))
      await pieces.scan()
    }
    expect(everything(t.sessionId, other)).toEqual(everything(t.sessionId))
    pieces.stop()
    other.close()
  })

  it('adds new work to the request it belongs to', async () => {
    const t = shopSession()
    await load(t)
    const last = () => store.entries(t.sessionId, true).at(-1)
    t.ask('Now add a receipt page')
    t.write('/work/shop/src/Receipt.tsx', 'export const Receipt = () => null\n')
    await load(t)
    expect(last()).toMatchObject({ seq: 5, status: 'working', fileCount: 1 })
    await load(t.say('The receipt page is added.'))
    expect(last()).toMatchObject({ seq: 5, status: 'done', summary: 'The receipt page is added.' })
  })
})

describe('transcripts that misbehave', () => {
  it('survives broken lines, odd records, line separators inside text and half-written records', async () => {
    const t = new FakeTranscript()
    t.ask('First line\u2028second line\u2029third')
    t.say('Done with it.')
    const path = t.save(root)
    appendFileSync(path, 'not json at all\n{"type":"user","message":null}\n{"type":"brand-new-kind","x":1}\n[1,2]\nnull\n\n')
    const from = t.records.length
    t.ask('Second request')
    t.say('Finished.')
    const more = t.text(t.records.slice(from))
    appendFileSync(path, more.slice(0, -40))
    await engine.scan()
    expect(store.entries(t.sessionId).at(-1)!.summary).toBe('')
    appendFileSync(path, more.slice(-40))
    await engine.scan()
    expect(store.entries(t.sessionId).at(-1)!.summary).toBe('Finished.')
    expect(prompts(t)).toEqual(['First line\u2028second line\u2029third', 'Second request'])
    expect(engine.status().errors).toEqual([])
  })

  it('keeps everything when Claude Code deletes the transcript or its folder, and picks it up if it returns', async () => {
    const t = shopSession()
    await load(t)
    const before = everything(t.sessionId)
    const state = () => store.session(t.sessionId)!.syncState
    const away = join(dir, 'away')
    for (const gone of [t.save(root), root]) {
      renameSync(gone, away)
      await engine.scan()
      expect(state()).toBe('archived')
      expect(everything(t.sessionId)).toEqual(before)
      renameSync(away, gone)
      await engine.scan()
      expect(state()).not.toBe('archived')
    }
  })

  it('keeps earlier requests when the transcript is rewritten shorter', async () => {
    const t = shopSession()
    await load(t)
    t.records = t.records.slice(t.records.findIndex((r) => r.message?.content === 'Make the pay button green and rounder'))
    await load(t)
    expect(prompts(t)).toHaveLength(4)
    expect(prompts(t)[0]).toBe('Add a checkout page with a coupon field')
    expect(new Set(store.entries(t.sessionId).map((e) => e.seq)).size).toBe(4)
  })
})

describe('what counts as a request', () => {
  it('ignores what the user did not write, and records messages sent meanwhile and interruptions', async () => {
    const t = new FakeTranscript()
    t.ask('Build the thing')
    t.ask('<task-notification>a job finished</task-notification>', { origin: { kind: 'task-notification' } })
    t.ask('Injected context', { isMeta: true })
    t.ask('Summary of the conversation so far', { isCompactSummary: true })
    t.bash('npm run build', 'ok')
    t.queue('Also make it blue')
    t.say('Built, and blue.')
    t.ask('Start over')
    t.ask('[Request interrupted by user]')
    await load(t)
    expect(store.entries(t.sessionId).map((e) => [e.prompt, e.queued, e.status])).toEqual([['Build the thing', false, 'done'], ['Also make it blue', true, 'done'], ['Start over', false, 'interrupted']])
  })

  it('marks files changed by shell commands as inferred', async () => {
    const t = new FakeTranscript()
    const id = t.ask('Write the notes')
    t.bash("cat > notes.md <<'EOF'\nhello\nEOF")
    t.bash('rm old.md')
    t.say('Notes written.')
    await load(t)
    expect(store.entry(t.sessionId, id)!.files).toMatchObject([{ displayPath: 'notes.md', kind: 'created', evidence: 'inferred' }, { displayPath: 'old.md', kind: 'deleted', evidence: 'inferred' }])
  })

  it('adds the work of helper agents to the request that started them, and keeps it when their transcript is gone', async () => {
    const t = new FakeTranscript()
    const id = t.ask('Refactor with a helper')
    startHelper(t)
    t.say('Refactored.')
    const path = helper(t, (agent, mark) => {
      agent.ask('Tidy utils', mark)
      agent.write('/work/shop/src/utils.ts', 'export {}\n')
    })
    const check = () => {
      expect(prompts(t)).toHaveLength(1)
      expect(store.entry(t.sessionId, id)!.files).toMatchObject([{ displayPath: 'src/utils.ts', agentId: 'helper1', evidence: 'verified' }])
    }
    await engine.scan()
    check()
    await engine.scan([t.sessionId])
    check()
    rmSync(path)
    store.db.exec('UPDATE sessions SET parser = 2')
    await engine.scan()
    check()
  })
})

describe('rewinding', () => {
  const ask = (t: FakeTranscript, text: string) => {
    const id = t.ask(text)
    t.say(`${text}, done.`)
    return id
  }
  const rewind = (t: FakeTranscript, cutUuid: string) => t.records.push({ type: 'last-prompt', rewound: true, cutUuid, sessionId: t.sessionId })
  const rewound = (t: FakeTranscript) => store.entries(t.sessionId, false).filter((e) => e.rewound).map((e) => e.prompt)

  it('marks what was undone and not what came after, however the session is read', async () => {
    const t = new FakeTranscript()
    ask(t, 'one')
    const cut = ask(t, 'two')
    ask(t, 'three')
    rewind(t, cut)
    for (const next of ['four', 'five']) {
      ask(t, next)
      await load(t)
      expect(rewound(t)).toEqual(['two', 'three'])
    }
  })

  it('corrects what an older version saved, and keeps requests only Buildlog still has', async () => {
    const t = new FakeTranscript()
    ask(t, 'gone')
    ask(t, 'gone too')
    await load(t)
    // Claude Code shortened the transcript, and the session went on.
    t.records = []
    rewind(t, ask(t, 'two'))
    ask(t, 'three')
    await load(t)
    store.db.exec("UPDATE sessions SET parser = 2; UPDATE entries SET rewound = prompt NOT LIKE 'gone%'")
    await engine.scan()
    const all = store.entries(t.sessionId, false)
    expect(all.map((e) => [e.seq, e.prompt])).toEqual([[1, 'gone'], [2, 'gone too'], [3, 'two'], [4, 'three']])
    expect(rewound(t)).toEqual(['two'])
    expect(store.search('gone').length).toBeGreaterThan(0)
  })
})

describe('finding Claude Code', () => {
  it('uses CLAUDE_CONFIG_DIR, the home folder and folders the user added, each once', () => {
    const [custom, extra] = [join(dir, 'custom'), join(dir, 'extra')]
    for (const folder of [custom, extra, root]) mkdirSync(join(folder, 'projects'), { recursive: true })
    const paths = findRoots({ home: dir, env: { CLAUDE_CONFIG_DIR: custom }, extra: [join(extra, 'projects'), extra] }).map((r) => r.path)
    for (const folder of [custom, extra]) expect(paths.filter((p) => p === folder)).toHaveLength(1)
  })

  it('looks again only at the folder that changed', () => {
    const paths = ['a', 'b'].map((name) => new FakeTranscript(`${name.repeat(8)}-0000-4000-8000-000000000001`, `/work/${name}`).title(name).save(root))
    const seen = new Seen()
    const found = () => findTranscripts(findRoots({ home: dir, env: {} }), seen).map((f) => f.size).sort()
    const [size] = found()
    for (const path of paths) appendFileSync(path, '\n')
    seen.forget(join(root, 'projects'), '-work-a/some.jsonl')
    expect(found()).toEqual([size, size! + 1])
    seen.forget()
    expect(found()).toEqual([size! + 1, size! + 1])
  })

  it('notices a change by itself', async () => {
    const t = shopSession()
    const path = t.save(root)
    const changed: string[] = []
    const watching = newEngine({ autoSync: true, onChanged: (ids: string[]) => changed.push(...ids) })
    await watching.start()
    await watching.scan()
    const from = t.records.length
    t.ask('One more thing')
    append(path, t.records.slice(from))
    // Blank lines change nothing, but macOS may still have been starting its watch when the first change was made.
    await expect.poll(() => (appendFileSync(path, '\n'), store.entries(t.sessionId).length), { timeout: 4_000, interval: 250 }).toBe(5)
    watching.stop()
    expect(changed).toContain(t.sessionId)
  })
})
