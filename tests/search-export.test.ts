import { describe, expect, it } from 'vitest'
import { buildArgs } from '../src/main/ai/claude-cli'
import { buildDigest, buildFocusedDigest } from '../src/main/ai/digest'
import { exportName, toJson, toMarkdown } from '../src/main/export'
import { cleanEnv } from '../src/main/process'
import { extractPoints, leadSentences } from '../src/main/transcript/text'
import { redact } from '../src/shared/redact'
import { hasAllTerms, markTerms, rankSessions, searchTerms } from '../src/shared/search'
import type { SessionMatch } from '../src/shared/types'
import { load, reopen, store, useHome } from './home'
import { FakeTranscript, shopSession } from './transcript'

// Assembled at run time so that no scanner mistakes this file for a leak.
const KEY = ['sk', 'ant', 'api03', 'abcdefghijklmnopqrstuvwxyz0123456789'].join('-')
useHome()

describe('search', () => {
  const seqs = (id: string, query: string) => store.searchSession(id, query).map((h) => h.seq)

  it('finds requests, summaries, files and commands by the start of every word, best place first', async () => {
    const { id } = await load(shopSession())
    const found: Record<string, number[]> = { coupon: [2, 1], 'styles.css': [3], vitest: [2], rememb: [2], nothinglikethis: [], 'pay green': [3], 'pay purple': [], 'che pag': [1] }
    for (const [query, want] of Object.entries(found)) expect(seqs(id, query), query).toEqual(want)
    expect(store.searchSession(id, 'coupon')[0]).toMatchObject({ field: 'request', snippet: expect.stringContaining('\u0001coupon\u0002') })
    expect(store.searchSession(id, 'adyen')[0]).toMatchObject({ seq: 4, field: 'summary' })
    expect(store.searchSession(id, 'styles.css')[0]).toMatchObject({ field: 'file' })
    // Search operators are plain text.
    for (const query of ['"', 'a AND', 'NEAR(', '* OR *', "'; DROP TABLE entries; --", 'src/', '(', '-']) for (const run of [() => store.search(query), () => seqs(id, query)]) expect(run).not.toThrow()
    expect(store.entries(id)).toHaveLength(4)
    // An index from before Claude's reply had its own column is built again.
    store.db.exec('DROP TABLE search; CREATE VIRTUAL TABLE search USING fts5(session UNINDEXED, entry UNINDEXED, request, summary, file, command)')
    reopen()
    expect(seqs(id, 'adyen')).toEqual([4])
  })

  it('keeps the newest matches of a very common word', () => {
    const { db } = store
    const [session, entry, index] = ["INSERT INTO sessions (id, project, path, started_at, updated_at) VALUES (?, '/work/shop', '', ?, ?)", "INSERT INTO entries (rowid, session, id, seq, ts, prompt, counted) VALUES (?, ?, ?, ?, ?, 'soup', 1)", "INSERT INTO search (rowid, session, entry, request) VALUES (?, ?, ?, 'soup')"].map((sql) => db.prepare(sql))
    db.exec('BEGIN')
    for (let i = 1; i <= 5_200; i++) {
      const id = `s${Math.ceil(i / 26)}`
      if (i % 26 === 1) session!.run(id, i, i)
      entry!.run(i, id, `e${i}`, i, i)
      index!.run(i, id, `e${i}`)
    }
    db.exec('COMMIT')
    const found = store.search('soup').map((m) => m.sessionId)
    expect([found.includes('s200'), found.includes('s1')]).toEqual([true, false])
  })

  it('groups results by session, with your own words first and forked requests only where they came from', async () => {
    const make = (n: string, day: number, ask: string, say: string) => {
      const t = new FakeTranscript(`${n.repeat(8)}-0000-4000-8000-000000000002`, '/work/notes', `2026-03-0${day}T09:00:00Z`)
      t.ask(ask)
      return t.say(say)
    }
    const one = make('b', 5, 'Add tags to notes', 'Tags work now. The sidebar lists every tag, and the search box filters by them.')
    const two = make('c', 1, 'Make the sidebar narrower', 'The sidebar is 220 pixels wide now.')
    const original = shopSession()
    const fork = make('d', 3, 'Add a coupon banner to the home page', 'The home page shows a coupon banner.')
    fork.records.unshift({ type: 'derived-from', sessionId: fork.sessionId, sessions: [{ id: original.sessionId, via: 'fork' }] }, ...original.records.filter((r) => r.uuid).map((r) => ({ ...r, sessionId: fork.sessionId })))
    await load(one, two, original, fork)
    const results = (query: string) => Object.fromEntries(store.search(query).map((m) => [m.sessionId, [m.best, m.total]]))
    expect(results('sidebar')).toEqual({ [two.sessionId]: ['request', 1], [one.sessionId]: ['summary', 1] })
    expect(results('coupon')).toMatchObject({ [original.sessionId]: ['request', 2], [fork.sessionId]: ['request', 1] })
  })

  it('splits, matches and marks words', () => {
    expect(searchTerms('Dark  MODE dark-mode!')).toEqual(['dark', 'mode'])
    expect(searchTerms('  ')).toEqual([])
    expect([['din', 'date'], ['inner'], ['date', 'lunch']].map((terms) => hasAllTerms('Wrong date on dinners', terms))).toEqual([true, false, false])
    expect(markTerms('The sidebar sits beside the side panel', ['side', 'sidebar'])).toBe('The \u0001sidebar\u0002 sits beside the \u0001side\u0002 panel')
    expect(markTerms('Café menu', ['cafe'])).toBe('Café menu')
    expect(markTerms('a.b (c)', searchTerms('('))).toBe('a.b (c)')
  })

  it('ranks names first, then your requests, Claude and files, newest first within each', () => {
    const sessions = [['old-title', 'Sidebar spacing', 1], ['new-reply', 'Theme work', 9], ['mid-request', 'Header', 5], ['newer-request', 'Footer', 7], ['files', 'Cleanup', 8], ['project', 'Tidy up', 6]]
      .map(([id, title, updatedAt]) => ({ id: id as string, title: title as string, updatedAt: updatedAt as number, projectName: id === 'project' ? 'sidebar kit' : 'potluck' }))
    const match = (sessionId: string, best: SessionMatch['best']): SessionMatch => ({ sessionId, best, total: 1, hits: [] })
    const matches = [match('new-reply', 'reply'), match('mid-request', 'request'), match('newer-request', 'request'), match('files', 'file'), match('old-title', 'reply')]
    const order = ['old-title', 'project', 'newer-request', 'mid-request', 'new-reply', 'files']
    expect(rankSessions(sessions, matches, ['sidebar']).map((r) => r.session.id)).toEqual(order)
    expect(rankSessions(sessions, matches, ['sidebar'], 2).map((r) => r.session.id)).toEqual(order.slice(0, 2))
    expect(rankSessions(sessions, [match('gone', 'request')], ['zzz'])).toEqual([])
  })
})

it('keeps secrets out of the database, an export and a prompt, and leaves ordinary code alone', async () => {
  const bearer = 'a1'.repeat(20)
  const t = new FakeTranscript()
  const id = t.ask(`Use this key: ${KEY}`)
  t.write('/work/shop/.env', `ANTHROPIC_API_KEY=${KEY}\nDATABASE_URL=postgres://admin:hunter2secret@db/app\n`)
  t.bash(`curl -H "Authorization: Bearer ${bearer}" https://example.com`, `ok ${KEY}`)
  const session = await load(t.say(`Saved ${KEY} to .env.`))
  const everywhere = [toMarkdown(store, session), toJson(store, session), ...buildDigest(store, session).parts, JSON.stringify(store.entry(session.id, id))].join('\n')
  for (const secret of [KEY, 'hunter2secret', bearer]) expect(everywhere).not.toContain(secret)
  expect(everywhere).toContain('[redacted')
  expect(store.search(KEY)).toEqual([])
  for (const code of ['const token = useToken()', 'password: string', 'apiKey: process.env.API_KEY', 'design-tokens.css', 'secret = getSecret(name)', 'https://example.com/a?page=2']) expect(redact(code)).toBe(code)
})

it('exports a session in order, marking what is proven, and gives all of it to Claude', async () => {
  const session = await load(shopSession())
  const text = toMarkdown(store, session)
  const at = ['# Shop checkout', 'Add a checkout page', 'applied twice, fix it', 'pay button green', 'Which payment providers'].map((s) => text.indexOf(s))
  expect(at).toEqual(at.filter((n) => n >= 0).sort((a, b) => a - b))
  for (const part of ['`src/Checkout.tsx`', 'verified', 'a later attempt succeeded']) expect(text).toContain(part)
  expect(JSON.stringify(JSON.parse(toJson(store, session)))).toContain('Shop checkout')
  expect(exportName({ ...session, title: 'A/B: "odd" name?' }, 'md')).toMatch(/^[^/\\:*?"<>|]+\.md$/)

  const digest = buildDigest(store, session).parts.join('\n')
  for (const n of [1, 2, 3, 4]) expect(digest).toContain(`<request number="${n}"`)
  expect(buildFocusedDigest(store, session, 'coupon twice', 900).length).toBeLessThan(2_500)
  // Rows an older version left without these still open.
  store.db.exec('UPDATE entries SET points = NULL, decisions = NULL, types = NULL, report = NULL')
  const [entry] = store.entries(session.id)
  expect(entry!.types).toEqual([])
  expect(store.entry(session.id, entry!.id)).toMatchObject({ points: [], decisions: [], report: '' })
})

it('asks Claude without tools, a saved session or the surrounding Claude Code', () => {
  const args = buildArgs(new Set(['--strict-mcp-config', '--safe-mode']), 'system')
  expect(args[args.indexOf('--tools') + 1]).toBe('')
  expect(args).toEqual(expect.arrayContaining(['--no-session-persistence', '--strict-mcp-config']))
  for (const flag of ['--resume', '--continue', '-c', '-r', '--dangerously-skip-permissions']) expect(args).not.toContain(flag)
  process.env.CLAUDECODE = '1'
  expect(cleanEnv().CLAUDECODE).toBeUndefined()
  delete process.env.CLAUDECODE
})

it('takes points and a summary from Claude’s message without rewording it', () => {
  expect(extractPoints('- Added a dark theme\n- The save button did nothing. It now shows a message.\n- Used SQLite instead of JSON files\n- `src/app.ts`: added the router\n- You can run `npm start`')).toEqual([
    { kind: 'feature', text: 'Added a dark theme' }, { kind: 'fix', text: 'The save button did nothing. It now shows a message.' }, { kind: 'decision', text: 'Used SQLite instead of JSON files' },
  ])
  expect(leadSentences('The checkout page is built, with a coupon field.\n\n- Added a page\n- Fixed an error')).toBe('The checkout page is built, with a coupon field.')
  expect(leadSentences('Done:\n\n- Added a page\n- Fixed `x.ts`\n- All tests pass')).toBe('Added a page. Fixed x.ts. All tests pass.')
})
