import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildArgs, cleanEnv } from '../src/main/ai/claude-cli'
import { buildDigest, buildFocusedDigest } from '../src/main/ai/digest'
import { Store } from '../src/main/db'
import { exportName, toJson, toMarkdown } from '../src/main/export'
import { SyncEngine } from '../src/main/sync/engine'
import { redact } from '../src/shared/redact'
import { extractPoints, leadSentences } from '../src/main/transcript/text'
import { FakeTranscript, shopSession, tempDir } from './transcript'

// Assembled at run time so that no scanner mistakes this file for a leak.
const KEY = ['sk', 'ant', 'api03', 'abcdefghijklmnopqrstuvwxyz0123456789'].join('-')

let dir: string
let store: Store
let engine: SyncEngine
const load = async (t: FakeTranscript) => {
  t.save(join(dir, '.claude'))
  await engine.scan()
  return store.session(t.sessionId)!
}
beforeEach(() => {
  dir = tempDir()
  store = new Store(join(dir, 'test.db'))
  engine = new SyncEngine(store, { home: dir, env: {}, autoSync: false })
})
afterEach(() => {
  engine.stop()
  store.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('search', () => {
  const seqs = (query: string, id: string) => store.searchSession(id, query).map((h) => h.seq).sort()

  it('finds requests, summaries, files and commands', async () => {
    const { id } = await load(shopSession())
    expect(seqs('coupon', id)).toEqual(expect.arrayContaining([1, 2]))
    expect(seqs('styles.css', id)).toContain(3)
    expect(seqs('vitest', id)).toContain(2)
    expect(seqs('rememb', id)).toContain(2)
    expect(seqs('nothinglikethis', id)).toEqual([])
  })

  it('needs every word, each at least as the start of a word', async () => {
    const { id } = await load(shopSession())
    expect(seqs('pay green', id)).toEqual([3])
    expect(seqs('pay purple', id)).toEqual([])
    expect(seqs('che pag', id)).toEqual([1])
  })

  it('keeps the newest matches of a very common word', () => {
    const { db } = store
    db.exec('BEGIN')
    for (let i = 1; i <= 5_200; i++) {
      const session = `s${Math.ceil(i / 26)}`
      if (i % 26 === 1) db.prepare("INSERT INTO sessions (id, project, path, started_at, updated_at) VALUES (?, '/work/shop', '', ?, ?)").run(session, i, i)
      db.prepare("INSERT INTO entries (rowid, session, id, seq, ts, prompt, counted) VALUES (?, ?, ?, ?, ?, 'soup', 1)").run(i, session, `e${i}`, i, i)
      db.prepare("INSERT INTO search (rowid, session, entry, request) VALUES (?, ?, ?, 'soup')").run(i, session, `e${i}`)
    }
    db.exec('COMMIT')
    const found = new Set(store.search('soup').map((m) => m.sessionId))
    expect(found.has('s200')).toBe(true)
    expect(found.has('s1')).toBe(false)
  })

  it('says where each request matched, best place first', async () => {
    const { id } = await load(shopSession())
    const hits = store.searchSession(id, 'coupon')
    expect(hits.map((h) => h.seq)).toEqual([2, 1])
    expect(hits.every((h) => h.field === 'request')).toBe(true)
    expect(hits[0]!.snippet).toContain('\u0001coupon\u0002')
    expect(store.searchSession(id, 'adyen')[0]).toMatchObject({ seq: 4, field: 'summary' })
    expect(store.searchSession(id, 'styles.css')[0]).toMatchObject({ seq: 3, field: 'file' })
  })

  it('groups results by session, with your own words before Claude\'s', async () => {
    const one = new FakeTranscript('bbbbbbbb-0000-4000-8000-000000000002', '/work/notes', '2026-03-05T09:00:00Z')
    one.title('Notes app')
    one.ask('Add tags to notes')
    one.say('Tags work now. The sidebar lists every tag, and the search box filters by them.')
    await load(one)
    const two = new FakeTranscript('cccccccc-0000-4000-8000-000000000003', '/work/notes', '2026-03-01T09:00:00Z')
    two.title('Notes sidebar')
    two.ask('Make the sidebar narrower')
    two.say('The sidebar is 220 pixels wide now.')
    await load(two)
    const found = store.search('sidebar')
    expect(found).toHaveLength(2)
    const byId = new Map(found.map((m) => [m.sessionId, m]))
    expect(byId.get(two.sessionId)).toMatchObject({ best: 'request', total: 1 })
    expect(byId.get(one.sessionId)).toMatchObject({ best: 'summary', total: 1 })
  })

  it('keeps a forked request only in the session it came from', async () => {
    const original = shopSession()
    await load(original)
    const fork = new FakeTranscript('dddddddd-0000-4000-8000-000000000004', '/work/shop', '2026-03-03T09:00:00Z')
    fork.records.push({ type: 'derived-from', sessionId: fork.sessionId, sessions: [{ id: original.sessionId, via: 'fork' }] }, ...original.records.filter((r) => r.uuid).map((r) => ({ ...r, sessionId: fork.sessionId })))
    fork.ask('Add a coupon banner to the home page')
    fork.say('The home page shows a coupon banner.')
    await load(fork)
    const found = new Map(store.search('coupon').map((m) => [m.sessionId, m]))
    expect(found.get(original.sessionId)?.total).toBe(2)
    expect(found.get(fork.sessionId)?.total).toBe(1)
  })

  it('treats search operators as plain text', async () => {
    const { id } = await load(shopSession())
    for (const query of ['"', 'a AND', 'NEAR(', '* OR *', "'; DROP TABLE entries; --", 'src/', '(', '-']) {
      expect(() => store.search(query)).not.toThrow()
      expect(() => store.searchSession(id, query)).not.toThrow()
    }
    expect(store.entries(id)).toHaveLength(4)
  })

  it('rebuilds an index from before Claude\'s reply had its own column', async () => {
    const { id } = await load(shopSession())
    store.db.exec('DROP TABLE search')
    store.db.exec('CREATE VIRTUAL TABLE search USING fts5(session UNINDEXED, entry UNINDEXED, request, summary, file, command)')
    store.close()
    store = new Store(join(dir, 'test.db'))
    expect(seqs('adyen', id)).toEqual([4])
  })
})

describe('secrets', () => {
  it('never reach the database, an export or a prompt', async () => {
    const t = new FakeTranscript()
    t.ask(`Use this key: ${KEY}`)
    t.write('/work/shop/.env', `ANTHROPIC_API_KEY=${KEY}\nDATABASE_URL=postgres://admin:hunter2secret@db/app\n`)
    t.bash(`curl -H "Authorization: Bearer ${'a1'.repeat(20)}" https://example.com`, `ok ${KEY}`)
    t.say(`Saved ${KEY} to .env.`)
    const session = await load(t)
    const everywhere = [toMarkdown(store, session), toJson(store, session), ...buildDigest(store, session).parts.map((p: any) => (typeof p === 'string' ? p : JSON.stringify(p))), JSON.stringify(store.entry(session.id, store.entries(session.id)[0]!.id))].join('\n')
    for (const secret of [KEY, 'hunter2secret', 'a1'.repeat(20)]) expect(everywhere).not.toContain(secret)
    expect(everywhere).toContain('[redacted')
    expect(store.search(KEY)).toEqual([])
  })

  it('leaves ordinary code alone', () => {
    for (const code of ['const token = useToken()', 'password: string', 'apiKey: process.env.API_KEY', 'design-tokens.css', 'secret = getSecret(name)', 'https://example.com/a?page=2']) expect(redact(code)).toBe(code)
  })
})

describe('export', () => {
  it('writes a Markdown log in order, marking what is proven', async () => {
    const session = await load(shopSession())
    const text = toMarkdown(store, session)
    const at = ['Add a checkout page', 'applied twice, fix it', 'pay button green', 'Which payment providers'].map((s) => text.indexOf(s))
    expect(at.every((n, i) => n > 0 && (i === 0 || n > at[i - 1]!))).toBe(true)
    expect(text).toContain('# Shop checkout')
    expect(text).toContain('`src/Checkout.tsx`')
    expect(text).toContain('verified')
    expect(text).toContain('a later attempt succeeded')
  })

  it('writes JSON that can be read back', async () => {
    const session = await load(shopSession())
    const data = JSON.parse(toJson(store, session))
    expect(JSON.stringify(data)).toContain('Shop checkout')
    expect(exportName({ ...session, title: 'A/B: "odd" name?' }, 'md')).toMatch(/^[^/\\:*?"<>|]+\.md$/)
  })
})

describe('asking Claude', () => {
  it('gives Claude no tools and saves no session', () => {
    const args = buildArgs(new Set(['--strict-mcp-config', '--safe-mode']), 'system')
    expect(args[args.indexOf('--tools') + 1]).toBe('')
    expect(args).toContain('--no-session-persistence')
    expect(args).toContain('--strict-mcp-config')
    for (const flag of ['--resume', '--continue', '-c', '-r', '--dangerously-skip-permissions']) expect(args).not.toContain(flag)
  })

  it('does not leak the surrounding Claude Code session into the run', () => {
    process.env.CLAUDECODE = '1'
    expect(cleanEnv().CLAUDECODE).toBeUndefined()
    delete process.env.CLAUDECODE
  })

  it('sends every request, and keeps within the limit when asked a question', async () => {
    const session = await load(shopSession())
    const { parts } = buildDigest(store, session)
    const all = JSON.stringify(parts)
    for (const n of [1, 2, 3, 4]) expect(all).toContain(`<request number=\\"${n}\\"`)
    expect(buildFocusedDigest(store, session, 'coupon twice', 900).length).toBeLessThan(2_500)
  })
})

describe('points from Claude’s message', () => {
  it('sorts statements without rewording them, and skips notes about files', () => {
    const points = extractPoints('- Added a dark theme\n- The save button did nothing. It now shows a message.\n- Used SQLite instead of JSON files\n- `src/app.ts`: added the router\n- You can run `npm start`')
    expect(points).toEqual([
      { kind: 'feature', text: 'Added a dark theme' },
      { kind: 'fix', text: 'The save button did nothing. It now shows a message.' },
      { kind: 'decision', text: 'Used SQLite instead of JSON files' },
    ])
  })
})

describe('summaries', () => {
  it('use the opening sentence, not a list squeezed into a line', () => {
    expect(leadSentences('The checkout page is built, with a coupon field.\n\n- Added a page\n- Fixed an error')).toBe('The checkout page is built, with a coupon field.')
  })
  it('keep list items apart when the list is all there is', () => {
    expect(leadSentences('Done:\n\n- Added a page\n- Fixed `x.ts`\n- All tests pass')).toBe('Added a page. Fixed x.ts. All tests pass.')
  })
})

describe('null safety on entry reads', () => {
  it('returns empty arrays when points, decisions or types are null in SQLite', async () => {
    const session = await load(shopSession())
    const entry = store.entries(session.id)[0]!
    ;(store as unknown as { db: { prepare: (sql: string) => { run: (...args: unknown[]) => void } } }).db
      .prepare('UPDATE entries SET points = NULL, decisions = NULL, types = NULL, report = NULL WHERE session = ? AND id = ?')
      .run(session.id, entry.id)
    expect(store.entries(session.id)[0]!.types).toEqual([])
    expect(store.entry(session.id, entry.id)).toMatchObject({ points: [], decisions: [], report: '' })
  })
})
