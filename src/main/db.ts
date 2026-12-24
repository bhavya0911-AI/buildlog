import { DatabaseSync, type StatementSync } from 'node:sqlite'
import { basename } from 'node:path'
import type {
  Activity, DataInfo, EntryDetail, EntrySummary, Evidence, FileChange, FileChangeKind, ProjectPlan, ProjectSummary, PullRequestNews, Question, SessionApp, SearchField, SearchHit, SessionDoc, SessionMatch, SessionSummary, Settings, StoryAnalysis, StoryCheck, StoryDocKind, StoryRef, SyncState,
} from '@shared/types'
import { knownTheme } from '@shared/types'
import { DEFAULT_CHAT, DEFAULT_MODELS } from '@shared/chat'
import { FIELD_RANK, searchTerms } from '@shared/search'
import { EMPTY_PLAN, mergePlanDocs, type PlanDoc } from '@shared/plan'
import { sumTokens, usedTokens, windowFor, type PlanLimits, type ProviderLimits, type TokenUse, type UsageRow } from '@shared/usage'
import { labelOf } from './whats-new'
import type { FinalEntry } from './transcript/finalize'
import type { ParserState, SessionMeta } from './transcript/parser'

const parseList = <T>(raw: string | null | undefined): T[] => {
  try {
    const v = JSON.parse(raw || '[]')
    return Array.isArray(v) ? v : []
  } catch {
    return []
  }
}
/** A name as it is kept: on one line, and not endless. */
export const cleanName = (name: unknown): string => (typeof name === 'string' ? name.replace(/\s+/g, ' ').trim().slice(0, 120) : '')
const modelNames = (list: unknown[]): string[] => [...new Set(list.map((m) => (typeof m === 'string' ? m.trim() : '')))].filter((m) => m && m !== '<synthetic>' && m !== 'default')

const SCHEMA = `
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY, project TEXT NOT NULL, title TEXT, title_source TEXT, started_at INTEGER, updated_at INTEGER,
  fork_of TEXT, version TEXT, branch TEXT, compactions INTEGER DEFAULT 0, skipped INTEGER DEFAULT 0,
  path TEXT NOT NULL, size INTEGER, mtime REAL, offset INTEGER, print TEXT, agents TEXT DEFAULT '', parser INTEGER, state TEXT,
  synced_at INTEGER, missing INTEGER DEFAULT 0, error TEXT
);
CREATE TABLE IF NOT EXISTS entries (
  session TEXT NOT NULL, id TEXT NOT NULL, seq INTEGER NOT NULL, kind TEXT, ts INTEGER, end_ts INTEGER, prompt TEXT, images INTEGER,
  queued INTEGER, rewound INTEGER, interrupted INTEGER, failed INTEGER, finished INTEGER, counted INTEGER,
  summary TEXT, summary_source TEXT, types TEXT, report TEXT, narrative TEXT, points TEXT, decisions TEXT, agents TEXT,
  PRIMARY KEY (session, id)
);
CREATE INDEX IF NOT EXISTS entries_order ON entries (session, seq);
CREATE INDEX IF NOT EXISTS entries_counted ON entries (session, seq) WHERE counted = 1;
CREATE TABLE IF NOT EXISTS files (
  session TEXT NOT NULL, entry TEXT NOT NULL, id TEXT NOT NULL, agent TEXT NOT NULL DEFAULT '', path TEXT, display TEXT, kind TEXT, evidence TEXT, via TEXT,
  adds INTEGER, dels INTEGER, patch TEXT, truncated INTEGER, note TEXT, note_source TEXT, ts INTEGER,
  PRIMARY KEY (session, entry, id)
);
CREATE INDEX IF NOT EXISTS files_path ON files (session, path);
CREATE TABLE IF NOT EXISTS activities (
  session TEXT NOT NULL, entry TEXT NOT NULL, id TEXT NOT NULL, agent TEXT NOT NULL DEFAULT '', tool TEXT, kind TEXT, title TEXT, description TEXT,
  outcome TEXT, result TEXT, output TEXT, routine INTEGER, resolved_by TEXT, ts INTEGER, duration INTEGER,
  PRIMARY KEY (session, entry, id)
);
CREATE TABLE IF NOT EXISTS tokens (session TEXT NOT NULL, entry TEXT NOT NULL, agent TEXT NOT NULL DEFAULT '', read INTEGER, written INTEGER, reused INTEGER, PRIMARY KEY (session, entry, agent));
CREATE TABLE IF NOT EXISTS contexts (session TEXT PRIMARY KEY, used INTEGER NOT NULL, model TEXT NOT NULL, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS docs (session TEXT PRIMARY KEY, markdown TEXT, created_at INTEGER, model TEXT, entries INTEGER);
CREATE TABLE IF NOT EXISTS questions (id TEXT PRIMARY KEY, session TEXT, question TEXT, answer TEXT, created_at INTEGER);
CREATE TABLE IF NOT EXISTS stories (id TEXT PRIMARY KEY, project TEXT NOT NULL, created_at INTEGER, data TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS stories_project ON stories (project, created_at);
CREATE TABLE IF NOT EXISTS story_docs (story TEXT NOT NULL, kind TEXT NOT NULL, markdown TEXT NOT NULL, written TEXT NOT NULL, edited_at INTEGER, PRIMARY KEY (story, kind));
CREATE TABLE IF NOT EXISTS story_revisions (id INTEGER PRIMARY KEY, story TEXT NOT NULL, kind TEXT NOT NULL, markdown TEXT NOT NULL, written TEXT NOT NULL, edited_at INTEGER);
CREATE TABLE IF NOT EXISTS story_cache (key TEXT PRIMARY KEY, value TEXT NOT NULL, used_at INTEGER);
CREATE TABLE IF NOT EXISTS plans (project TEXT PRIMARY KEY, data TEXT NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS project_prs (project TEXT PRIMARY KEY, fetched_at INTEGER NOT NULL, data TEXT NOT NULL, error TEXT);
CREATE TABLE IF NOT EXISTS places (list TEXT NOT NULL, id TEXT NOT NULL, place INTEGER NOT NULL, PRIMARY KEY (list, id));
CREATE TABLE IF NOT EXISTS names (kind TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL, PRIMARY KEY (kind, id));
CREATE TABLE IF NOT EXISTS deleted (session TEXT PRIMARY KEY, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
CREATE INDEX IF NOT EXISTS sessions_project ON sessions (project, started_at);
CREATE INDEX IF NOT EXISTS sessions_updated ON sessions (updated_at);
`

export interface StoryData {
  model: string | null
  sessionIds: string[]
  /** Every session that was on offer, so later ones can be counted as new. */
  offered: string[]
  context: string
  refs: StoryRef[]
  /** Copies left out because a fork repeated them. */
  repeated: string[]
  analysis: StoryAnalysis
  gaps: string[]
  checks: StoryCheck[]
  checkedAt: number | null
}

interface StoryDocRow {
  kind: StoryDocKind
  markdown: string
  written: string
  editedAt: number | null
  revisions: number
}

/** Your request, Claude's short summary and the rest of its reply are kept apart, so each can count for what it is. */
const SEARCH_TABLE = 'CREATE VIRTUAL TABLE IF NOT EXISTS search USING fts5(session UNINDEXED, entry UNINDEXED, request, summary, reply, file, command, tokenize = "unicode61 remove_diacritics 2 tokenchars \'_\'")'
/** Column weights for bm25, in table order. */
const SEARCH_WEIGHTS = '0, 0, 10, 5, 1.5, 1, 0.5'
const SEARCH_FIELDS: SearchField[] = ['request', 'summary', 'reply', 'file', 'command']
const SNIPPET_WORDS: Record<SearchField, number> = { request: 16, summary: 16, reply: 16, file: 10, command: 12 }

type Row = Record<string, any>
type Names = Record<'project' | 'session', Map<string, string>>

const SNIPPETS = SEARCH_FIELDS.map((f, i) => `snippet(search, ${i + 2}, char(1), char(2), '…', ${SNIPPET_WORDS[f]}) ${f}`).join(', ')
function toHit(r: Row): SearchHit {
  const field = SEARCH_FIELDS.find((f) => String(r[f] ?? '').includes('\u0001')) ?? 'request'
  return { sessionId: r.session, entryId: r.entry, seq: r.seq, ts: r.ts, snippet: String(r[field]).replace(/\s+/g, ' ').trim(), field }
}
const LIVE_WINDOW = 5 * 60_000
const PROMPT_PREVIEW = 900
/** The name of the project list in `places`. Every other list there is a project, named by its folder. */
export const PROJECTS = 'projects'

export interface SessionCursor {
  path: string
  size: number
  mtime: number
  offset: number
  print: string
  agents: string
  parser: number
  missing: boolean
  error: string | null
}

export class Store {
  readonly db: DatabaseSync
  private readonly cache = new Map<string, StatementSync>()

  constructor(readonly path: string) {
    this.db = new DatabaseSync(path)
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 8000;')
    this.db.exec(SCHEMA)
    // Added in version 30: which coding agent made each session.
    if (!(this.db.prepare('PRAGMA table_info(sessions)').all() as Row[]).some((c) => c.name === 'app')) this.db.exec("ALTER TABLE sessions ADD COLUMN app TEXT NOT NULL DEFAULT 'claude'")
    const tokenColumns = (this.db.prepare('PRAGMA table_info(tokens)').all() as Row[]).map((c) => c.name)
    if (!tokenColumns.includes('cost_usd')) this.db.exec('ALTER TABLE tokens ADD COLUMN cost_usd REAL')
    if (!tokenColumns.includes('priced_tokens')) this.db.exec('ALTER TABLE tokens ADD COLUMN priced_tokens INTEGER')
    if (!tokenColumns.includes('model')) this.db.exec('ALTER TABLE tokens ADD COLUMN model TEXT')
    // Changed in version 37: Claude's reply got its own column. The old index is rebuilt from what is already here.
    const columns = this.db.prepare('PRAGMA table_info(search)').all() as Row[]
    if (columns.length && !columns.some((c) => c.name === 'reply')) this.db.exec('DROP TABLE search')
    this.db.exec(SEARCH_TABLE)
    if (!columns.some((c) => c.name === 'reply')) this.reindex()
  }

  close(): void {
    this.db.close()
  }

  private sql(text: string): StatementSync {
    let statement = this.cache.get(text)
    if (!statement) this.cache.set(text, (statement = this.db.prepare(text)))
    return statement
  }

  transaction<T>(run: () => T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const value = run()
      this.db.exec('COMMIT')
      return value
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  /* ------------------------------------------------------------- writing */

  cursors(): Map<string, SessionCursor> {
    return new Map(this.all('SELECT id, path, size, mtime, offset, print, agents, parser, missing, error FROM sessions').map((r) => [r.id, { ...r, missing: !!r.missing } as unknown as SessionCursor]))
  }

  /** Adds one row, given by column. One with the same key is replaced, or with `key` changed in place, where `merge` says how. */
  private put(table: string, row: Row, key?: string, merge: Record<string, string> = {}): void {
    const columns = Object.keys(row)
    this.sql(`INSERT ${key ? '' : 'OR REPLACE '}INTO ${table} (${columns}) VALUES (${columns.map(() => '?')})
      ${key ? `ON CONFLICT (${key}) DO UPDATE SET ${columns.map((c) => `${c} = ${merge[c] ?? `excluded.${c}`}`)}` : ''}`).run(...Object.values(row))
  }

  private one(text: string, ...values: (string | number | null)[]): Row | undefined {
    return this.sql(text).get(...values) as Row | undefined
  }

  private all<T = Row>(text: string, ...values: (string | number | null)[]): T[] {
    return this.sql(text).all(...values) as unknown as T[]
  }

  codexThread(session: string): string | null {
    const row = this.one("SELECT state FROM sessions WHERE id = ? AND app = 'chatgpt'", session)
    return row?.state ? JSON.parse(row.state).native : null
  }

  parserState(session: string): ParserState | null {
    try {
      return JSON.parse(this.one('SELECT state FROM sessions WHERE id = ?', session)?.state || 'null')
    } catch {
      return null
    }
  }

  saveSession(id: string, s: { project: string; title: string; titleSource: string; meta: SessionMeta; path: string; size: number; mtime: number; offset: number; print: string; agents: string; parser: number; state: string; app: SessionApp }): void {
    const { project, title, titleSource, meta, ...rest } = s
    this.put('sessions', {
      id, project, title, title_source: titleSource, started_at: meta.startedAt, updated_at: meta.updatedAt, fork_of: meta.forkedFrom, version: meta.version, branch: meta.gitBranch, compactions: meta.compactions, skipped: meta.skippedLines,
      ...rest, synced_at: Date.now(), missing: 0, error: null,
    }, 'id', { started_at: 'MIN(COALESCE(started_at, excluded.started_at), excluded.started_at)' })
    if (meta.context) this.put('contexts', { session: id, used: meta.context.used, model: meta.context.model, at: meta.context.ts })
  }

  setMissing(id: string, missing: boolean): void {
    this.sql('UPDATE sessions SET missing = ? WHERE id = ?').run(missing ? 1 : 0, id)
  }

  setError(id: string, path: string, message: string): void {
    if (this.isDeleted(id)) return
    this.put('sessions', { id, project: '', path, error: message, size: 0, mtime: 0, offset: 0, print: '', parser: 0, synced_at: Date.now() }, 'id', Object.fromEntries(['project', 'path', 'size', 'mtime', 'offset', 'print', 'parser', 'synced_at'].map((c) => [c, c])))
  }

  forgetSession(id: string): void {
    this.sql('DELETE FROM search WHERE rowid IN (SELECT rowid FROM entries WHERE session = ?)').run(id)
    for (const table of ['entries', 'files', 'activities', 'tokens', 'contexts']) this.db.prepare(`DELETE FROM ${table} WHERE session = ?`).run(id)
  }

  forgetEntry(session: string, id: string): void {
    this.sql('DELETE FROM search WHERE rowid = (SELECT rowid FROM entries WHERE session = ? AND id = ?)').run(session, id)
    for (const table of ['files', 'activities', 'tokens']) this.sql(`DELETE FROM ${table} WHERE session = ? AND entry = ?`).run(session, id)
    this.sql('DELETE FROM entries WHERE session = ? AND id = ?').run(session, id)
  }

  entryIds(session: string): string[] {
    return this.all('SELECT id FROM entries WHERE session = ? ORDER BY seq', session).map((r) => r.id)
  }

  saveEntry(session: string, e: FinalEntry): void {
    this.put('entries', {
      session, id: e.id, seq: e.seq, kind: e.kind, ts: e.ts, end_ts: e.endTs, prompt: e.prompt, images: e.imageCount, queued: +e.queued, rewound: +e.rewound, interrupted: +e.interrupted, failed: +e.failed, finished: +e.finished, counted: +e.counted,
      summary: e.summary, summary_source: e.summarySource, types: JSON.stringify(e.types), report: e.report, narrative: e.narrative, points: JSON.stringify(e.points), decisions: JSON.stringify(e.decisions), agents: JSON.stringify(e.agents),
    }, 'session, id', { ts: 'ts', rewound: 'MAX(rewound, excluded.rewound)' })
    this.sql("DELETE FROM files WHERE session = ? AND entry = ? AND agent = ''").run(session, e.id)
    this.sql("DELETE FROM activities WHERE session = ? AND entry = ? AND agent = ''").run(session, e.id)
    this.saveWork(session, e.id, e.files, e.activities, '')
    this.saveTokens(session, e.id, '', e.tokens, e.models)
    this.indexEntry(session, e.id)
  }

  /** Work done by a subagent, shown under the request that started it. */
  saveAgentWork(session: string, entry: string, agent: string, files: FileChange[], activities: Activity[], tokens: TokenUse, models?: string[]): void {
    this.sql('DELETE FROM files WHERE session = ? AND agent = ?').run(session, agent)
    this.sql('DELETE FROM activities WHERE session = ? AND agent = ?').run(session, agent)
    this.saveWork(session, entry, files, activities, agent)
    this.saveTokens(session, entry, agent, tokens, models)
    this.indexEntry(session, entry)
  }

  private saveTokens(session: string, entry: string, agent: string, t: TokenUse, models?: string[]): void {
    if (agent) this.sql('DELETE FROM tokens WHERE session = ? AND agent = ?').run(session, agent)
    else this.sql("DELETE FROM tokens WHERE session = ? AND entry = ? AND agent = ''").run(session, entry)
    const clean = modelNames(models ?? [])
    if (usedTokens(t)) this.put('tokens', { session, entry, agent, read: t.read, written: t.written, reused: t.reused, cost_usd: t.costUsd ?? null, priced_tokens: t.pricedTokens ?? null, model: clean.length ? JSON.stringify(clean) : null })
  }

  private saveWork(session: string, entry: string, files: FileChange[], activities: Activity[], agent: string): void {
    for (const f of files) {
      this.put('files', {
        session, entry, id: f.id, agent: agent || (f.agentId ?? ''), path: f.path, display: f.displayPath, kind: f.kind, evidence: f.evidence, via: f.via, adds: f.additions, dels: f.deletions,
        patch: f.patch, truncated: +f.patchTruncated, note: f.note, note_source: f.noteSource, ts: f.ts,
      })
    }
    for (const a of activities) {
      this.put('activities', {
        session, entry, id: a.id, agent: agent || (a.agentId ?? ''), tool: a.tool, kind: a.kind, title: a.title, description: a.description, outcome: a.outcome, result: a.result, output: a.output,
        routine: +a.routine, resolved_by: a.resolvedBy, ts: a.ts, duration: a.durationMs,
      })
    }
  }

  private reindex(): void {
    const all = this.all('SELECT session, id FROM entries')
    if (all.length) this.transaction(() => all.forEach((r) => this.indexEntry(r.session, r.id)))
  }

  private indexEntry(session: string, id: string): void {
    const e = this.one('SELECT rowid, prompt, summary, narrative FROM entries WHERE session = ? AND id = ?', session, id)
    if (!e) return
    const file = this.all('SELECT DISTINCT display FROM files WHERE session = ? AND entry = ?', session, id).map((r) => r.display).join('\n')
    const command = this.all('SELECT title FROM activities WHERE session = ? AND entry = ? AND routine = 0', session, id).map((r) => String(r.title).slice(0, 600)).join('\n')
    this.sql('DELETE FROM search WHERE rowid = ?').run(e.rowid)
    this.put('search', { rowid: e.rowid, session, entry: id, request: e.prompt, summary: e.summary ?? '', reply: e.narrative ?? '', file, command })
  }

  setSeq(session: string, id: string, seq: number): void {
    this.sql('UPDATE entries SET seq = ? WHERE session = ? AND id = ?').run(seq, session, id)
  }

  firstPrompt(session: string): string | null {
    return this.one("SELECT prompt FROM entries WHERE session = ? AND counted = 1 AND prompt <> '' ORDER BY seq LIMIT 1", session)?.prompt ?? null
  }

  clearRewinds(session: string, fromSeq: number): void {
    this.sql('UPDATE entries SET rewound = 0 WHERE session = ? AND seq >= ?').run(session, fromSeq)
  }

  rewind(session: string, entryId: string, last: number): void {
    this.sql('UPDATE entries SET rewound = 1 WHERE session = ? AND seq <= ? AND seq >= (SELECT seq FROM entries WHERE session = ? AND id = ?)').run(session, last, session, entryId)
  }

  entryForAgent(session: string, agent: string, ts: number): string | null {
    const rows = this.all('SELECT id, agents, ts FROM entries WHERE session = ? ORDER BY seq', session)
    return (rows.find((r) => agent in JSON.parse(r.agents || '{}')) ?? rows.filter((r) => r.ts <= ts).at(-1) ?? rows[0])?.id ?? null
  }

  /* ------------------------------------------------------------- reading */

  private sessionRow(r: Row, live: ReadonlySet<string>, syncing: ReadonlySet<string>, windows: Record<string, number>, names: Names): SessionSummary {
    const state: SyncState = r.error ? 'error' : r.missing ? 'archived' : syncing.has(r.id) ? 'syncing' : live.has(r.id) || Date.now() - r.mtime < LIVE_WINDOW ? 'live' : 'synced'
    const customTitle = names.session.get(r.id)
    const customProject = names.project.get(r.project)
    return {
      id: r.id, projectId: r.project, projectName: customProject ?? projectName(r.project), title: customTitle ?? (r.title || 'Untitled session'), titleSource: customTitle ? 'custom' : (r.title_source ?? 'prompt'), startedAt: r.started_at ?? r.mtime, updatedAt: r.updated_at ?? r.mtime,
      promptCount: r.prompts ?? 0, fileCount: r.files ?? 0, lastActivity: r.last || null, syncState: state, syncError: r.error, lastSyncedAt: r.synced_at ?? 0, sourcePath: r.path, sourceBytes: r.size ?? 0,
      forkedFrom: r.fork_of, claudeVersion: r.version, gitBranch: r.branch, compactions: r.compactions ?? 0, skippedLines: r.skipped ?? 0, hasDoc: !!r.doc, agent: r.app === 'antigravity' || r.app === 'chatgpt' ? r.app : 'claude',
      context: r.context_used ? { used: r.context_used, size: Math.max(r.context_used, windowFor(r.context_model, windows)), compactAt: null, parts: [], at: r.context_at } : null,
    }
  }

  private customNames(): Names {
    const names: Names = { project: new Map(), session: new Map() }
    for (const r of this.all('SELECT kind, id, name FROM names')) names[r.kind as keyof Names]?.set(r.id, r.name)
    return names
  }

  private sessionRows(where = '', ...values: string[]): Row[] {
    return this.sql(`SELECT s.id, s.project, s.title, s.title_source, s.started_at, s.updated_at, s.fork_of, s.version, s.branch, s.compactions, s.skipped, s.path, s.size, s.mtime, s.synced_at, s.missing, s.error, s.app, c.used context_used, c.model context_model, c.at context_at,
        (SELECT COUNT(*) FROM entries e WHERE e.session = s.id AND e.counted = 1) prompts,
        (SELECT COUNT(DISTINCT path) FROM files f WHERE f.session = s.id) files,
        (SELECT COALESCE(NULLIF(summary, ''), prompt) FROM entries e WHERE e.session = s.id AND e.counted = 1 ORDER BY seq DESC LIMIT 1) last,
        (SELECT 1 FROM docs d WHERE d.session = s.id) doc
      FROM sessions s LEFT JOIN contexts c ON c.session = s.id ${where} ORDER BY s.updated_at DESC`).all(...values) as Row[]
  }

  /** Two folders can share a name. Then enough of the path is shown to tell them apart. Asks for every folder with something in it. */
  private nameFor(names: Names): (project: string) => string {
    const folders = this.all("SELECT DISTINCT project FROM sessions s WHERE (error IS NOT NULL AND error <> '') OR EXISTS (SELECT 1 FROM entries e WHERE e.session = s.id AND e.counted = 1)")
    const plain = (id: string) => names.project.get(id) ?? projectName(id)
    const times = new Map<string, number>()
    for (const { project } of folders) times.set(plain(project), (times.get(plain(project)) ?? 0) + 1)
    return (id) => (names.project.has(id) || (times.get(plain(id)) ?? 0) < 2 ? plain(id) : id.split(/[\\/]/).slice(-2).join('/'))
  }

  /** Every project with its sessions, or only the one asked for. */
  projects(live: ReadonlySet<string> = new Set(), syncing: ReadonlySet<string> = new Set(), only?: string): ProjectSummary[] {
    const rows = only === undefined ? this.sessionRows() : this.sessionRows('WHERE s.project = ?', only)
    const windows = this.windows()
    const names = this.customNames()
    const projects = new Map<string, ProjectSummary>()
    for (const row of rows) {
      const session = this.sessionRow(row, live, syncing, windows, names)
      // Nothing was ever asked here: an empty window or an aborted start.
      if (!session.promptCount && !session.syncError) continue
      const project = projects.get(session.projectId) ?? { id: session.projectId, name: session.projectName, path: session.projectId, updatedAt: 0, sessions: [] }
      project.sessions.push(session)
      project.updatedAt = Math.max(project.updatedAt, session.updatedAt)
      projects.set(session.projectId, project)
    }
    const list = [...projects.values()]
    const name = this.nameFor(names)
    for (const project of list) {
      project.name = name(project.id)
      for (const session of project.sessions) session.projectName = project.name
    }
    // What was put in place by hand stays there. Anything newer goes above it, latest first.
    const places = this.places()
    for (const project of list) {
      const own = places.get(project.id)
      if (own) project.sessions.sort((a, b) => (own.get(a.id) ?? -1) - (own.get(b.id) ?? -1))
    }
    const own = places.get(PROJECTS)
    return list.sort((a, b) => (own?.get(a.id) ?? -1) - (own?.get(b.id) ?? -1) || b.updatedAt - a.updatedAt)
  }

  private places(): Map<string, Map<string, number>> {
    const lists = new Map<string, Map<string, number>>()
    for (const r of this.all('SELECT list, id, place FROM places')) lists.set(r.list, (lists.get(r.list) ?? new Map()).set(r.id, r.place))
    return lists
  }

  /** Keeps a custom Buildlog name for a project or session so syncing never overwrites it. */
  rename(kind: 'project' | 'session', id: string, name: string): void {
    if (name.trim()) this.put('names', { kind, id, name: name.trim() })
    else this.sql('DELETE FROM names WHERE kind = ? AND id = ?').run(kind, id)
  }

  /** Keeps a list in the given order. An empty one goes back to latest first. */
  arrange(list: string, ids: string[]): void {
    this.transaction(() => {
      this.sql('DELETE FROM places WHERE list = ?').run(list)
      for (const [place, id] of [...new Set(ids)].entries()) this.put('places', { list, id, place })
    })
  }

  /* ------------------------------------------------------------ deleting */

  isDeleted(session: string): boolean {
    return !!this.sql('SELECT 1 FROM deleted WHERE session = ?').get(session)
  }

  deletedSessions(): Set<string> {
    return new Set(this.all('SELECT session FROM deleted').map((r) => r.session))
  }

  /** Removes everything Buildlog holds about these sessions, and remembers to leave them out when syncing. Claude Code's own files are never touched. */
  private removeSessions(ids: string[]): void {
    for (const id of ids) {
      this.forgetSession(id)
      for (const [table, column] of [['docs', 'session'], ['questions', 'session'], ['places', 'id'], ['sessions', 'id']]) this.sql(`DELETE FROM ${table} WHERE ${column} = ?`).run(id)
      this.rename('session', id, '')
      this.put('deleted', { session: id, at: Date.now() })
    }
  }

  deleteSession(id: string): void {
    this.transaction(() => this.removeSessions([id]))
  }

  /** A project is the sessions of one folder, so a later session there brings it back with only that one in it. */
  deleteProject(project: string, unread: string[] = []): void {
    const ids = [...new Set([...(this.projects().find((p) => p.id === project)?.sessions.map((s) => s.id) ?? []), ...unread])]
    this.transaction(() => {
      this.removeSessions(ids)
      for (const table of ['story_docs', 'story_revisions']) this.sql(`DELETE FROM ${table} WHERE story IN (SELECT id FROM stories WHERE project = ?)`).run(project)
      for (const table of ['stories', 'project_prs']) this.sql(`DELETE FROM ${table} WHERE project = ?`).run(project)
      this.sql('DELETE FROM places WHERE list = ?').run(project)
      this.removePlan(project)
    })
  }

  /** The next sync reads them again, as far as Claude Code still has them. */
  restoreDeleted(): void {
    this.sql('DELETE FROM deleted').run()
  }

  session(id: string, live: ReadonlySet<string> = new Set()): SessionSummary | null {
    const [row] = this.sessionRows('WHERE s.id = ?', id)
    if (!row) return null
    const names = this.customNames()
    const session = this.sessionRow(row, live, new Set(), this.windows(), names)
    if (!session.promptCount && !session.syncError) return null
    return { ...session, projectName: this.nameFor(names)(session.projectId) }
  }

  /** Whether the newest request is the one sent at `since`, with its reply read to the end. The transcript's clock may be a little off. */
  hasReply(session: string, since: number): boolean {
    const last = this.one('SELECT ts, finished FROM entries WHERE session = ? AND counted = 1 ORDER BY seq DESC LIMIT 1', session)
    return !!last?.finished && last.ts >= since - 5_000
  }

  entries(session: string, live = false): EntrySummary[] {
    const files = new Map<string, Row[]>()
    for (const f of this.all('SELECT entry, display, path, kind, evidence, adds, dels FROM files WHERE session = ? ORDER BY ts', session)) {
      const known = files.get(f.entry)
      if (known) known.push(f)
      else files.set(f.entry, [f])
    }
    const work = new Map(this.all("SELECT entry, SUM(routine = 0) commands, SUM(outcome = 'error') errors, SUM(outcome = 'error' AND resolved_by IS NULL AND routine = 0) unresolved FROM activities WHERE session = ? GROUP BY entry", session).map((r) => [r.entry, r]))
    const rows = this.all('SELECT id, seq, kind, ts, end_ts, prompt, images, queued, rewound, interrupted, failed, finished, counted, summary, summary_source, types, report FROM entries WHERE session = ? ORDER BY seq', session)
    const tokens = new Map(this.all('SELECT entry, SUM(read) read, SUM(written) written, SUM(reused) reused FROM tokens WHERE session = ? GROUP BY entry', session).map((r) => [r.entry, { read: r.read, written: r.written, reused: r.reused } as TokenUse]))
    const own = this.one('SELECT project, started_at FROM sessions WHERE id = ?', session)
    const earlier = own && this.sql('SELECT 1 FROM sessions WHERE project = ? AND started_at < ? LIMIT 1').get(own.project, own.started_at)
    const began = own && !earlier ? basename(own.project) : null
    return rows.map((r, index): EntrySummary => {
      const changes = mergeFiles(files.get(r.id) ?? [])
      const last = index === rows.length - 1
      const open = !r.finished && r.counted
      const entry = {
        sessionId: session, id: r.id, seq: r.seq, kind: r.kind, counted: !!r.counted, ts: r.ts, endTs: r.end_ts, prompt: String(r.prompt).slice(0, PROMPT_PREVIEW), promptTruncated: r.prompt.length > PROMPT_PREVIEW,
        imageCount: r.images, status: r.failed ? 'failed' : r.interrupted ? 'interrupted' : open && last ? (live ? 'working' : 'interrupted') : 'done', rewound: !!r.rewound, queued: !!r.queued,
        summary: r.summary ?? '', summarySource: r.summary_source, types: parseList(r.types), files: changes.slice(0, 6).map((f) => ({ displayPath: f.display, kind: f.kind, evidence: f.evidence })), fileCount: changes.length,
        additions: changes.reduce((n, f) => n + (f.adds ?? 0), 0), deletions: changes.reduce((n, f) => n + (f.dels ?? 0), 0),
        commandCount: work.get(r.id)?.commands ?? 0, errorCount: work.get(r.id)?.errors ?? 0, unresolvedErrorCount: work.get(r.id)?.unresolved ?? 0, tokens: tokens.get(r.id) ?? null,
      } satisfies Omit<EntrySummary, 'label'>
      return { ...entry, label: labelOf(entry, r.report ?? '', began) }
    })
  }

  entry(session: string, id: string): EntryDetail | null {
    const r = this.one('SELECT id, prompt, report, points, decisions FROM entries WHERE session = ? AND id = ?', session, id)
    if (!r) return null
    const files = this.all<FileChange>("SELECT id, path, display displayPath, kind, evidence, via, adds additions, dels deletions, patch, truncated patchTruncated, note, note_source noteSource, ts, NULLIF(agent, '') agentId FROM files WHERE session = ? AND entry = ? ORDER BY ts", session, id)
      .map((f) => ({ ...f, patchTruncated: !!f.patchTruncated }))
    const activities = this.all<Activity>("SELECT id, tool, kind, title, description, outcome, result, output, routine, resolved_by resolvedBy, ts, duration durationMs, NULLIF(agent, '') agentId FROM activities WHERE session = ? AND entry = ? ORDER BY ts", session, id)
      .map((a) => ({ ...a, routine: !!a.routine }))
    return { id: r.id, prompt: r.prompt ?? '', report: r.report ?? '', points: parseList(r.points), decisions: parseList(r.decisions), files, activities }
  }

  /**
   * Every request's tokens, each once. A copy of a session starts with everything its original did,
   * under the same ids. Those belong to the original, whose session is the older one.
   * With a session, only its requests are read, and any copies of them.
   */
  usage(session?: string): UsageRow[] {
    const rows = this.sql(`SELECT e.session, e.id, e.ts, SUM(t.read) read, SUM(t.written) written, SUM(t.reused) reused, SUM(t.cost_usd) cost, SUM(t.priced_tokens) priced,
        GROUP_CONCAT(NULLIF(t.model, ''), char(10)) models, MAX(c.model) context_model
      FROM tokens t JOIN entries e ON e.session = t.session AND e.id = t.entry JOIN sessions s ON s.id = e.session LEFT JOIN contexts c ON c.session = s.id
      ${session === undefined ? '' : 'WHERE e.id IN (SELECT id FROM entries WHERE session = ?)'}
      GROUP BY e.session, e.id ORDER BY s.started_at, s.fork_of IS NOT NULL, e.seq`).all(...(session === undefined ? [] : [session])) as Row[]
    const seen = new Map<string, UsageRow>()
    // The saved state of a session can be large, so it is only read for the few that name no model anywhere else.
    const stateModels = new Map<string, string[]>()
    const stateModel = (session: string): string[] => {
      const known = stateModels.get(session) ?? modelNames([this.one("SELECT CASE WHEN json_valid(state) THEN json_extract(state, '$.model') END model FROM sessions WHERE id = ?", session)?.model])
      stateModels.set(session, known)
      return known
    }
    const modelsOf = (r: Row): string[] => {
      for (const list of [String(r.models ?? '').split('\n').flatMap((line) => (line.startsWith('[') ? parseList(line) : line)), [r.context_model]]) {
        const names = modelNames(list)
        if (names.length) return names
      }
      return stateModel(r.session)
    }
    for (const r of rows) {
      const tokens: TokenUse = { read: r.read, written: r.written, reused: r.reused, ...(r.priced && { costUsd: r.cost, pricedTokens: r.priced }) }
      const models = modelsOf(r)
      const first = seen.get(r.id)
      if (!first) seen.set(r.id, { sessionId: r.session, ts: r.ts, tokens, ...(models.length && { models }) })
      // Copied while Claude was still replying: the copy may hold more of it.
      else if (usedTokens(tokens) > usedTokens(first.tokens)) {
        first.tokens = tokens
        if (models.length) first.models = models
      }
    }
    return [...seen.values()]
  }

  /** One session's total, counted the same way as the Usage page. */
  sessionTokens(session: string): number {
    return usedTokens(sumTokens(this.usage(session).filter((r) => r.sessionId === session).map((r) => r.tokens)))
  }

  /** Claude's closing message for every request. */
  reports(session: string): Map<string, string> {
    return new Map(this.all('SELECT id, report FROM entries WHERE session = ? AND report IS NOT NULL', session).map((r) => [r.id, r.report]))
  }

  narrative(session: string, id: string): string {
    return this.one('SELECT narrative FROM entries WHERE session = ? AND id = ?', session, id)?.narrative ?? ''
  }

  /**
   * Every matching request. Every word has to be there, at least as the start of a word.
   * A very common word keeps its newest matches. Among those, originals come before their copies.
   */
  private matches(match: string, columns: string, session?: string, project?: string): Row[] {
    const rows = this.sql(`SELECT search.rowid, search.session, search.entry, bm25(search, ${SEARCH_WEIGHTS}) score, ${columns} e.seq, e.ts, s.started_at, s.fork_of IS NOT NULL forked
      FROM search JOIN entries e ON e.session = search.session AND e.id = search.entry JOIN sessions s ON s.id = search.session
      WHERE search MATCH ? AND (? IS NULL OR search.session = ?) AND (? IS NULL OR s.project = ?) AND s.id NOT IN (SELECT session FROM deleted)
      ORDER BY e.ts DESC, forked LIMIT 5000`).all(match, session ?? null, session ?? null, project ?? null, project ?? null) as Row[]
    return rows.sort((a, b) => a.forked - b.forked || a.started_at - b.started_at || a.seq - b.seq)
  }

  /**
   * Sessions with matching requests, each with its best few. The order is left to the caller, which also knows the names.
   * A request copied into a fork is kept only in the session it came from.
   */
  search(query: string, perSession = 3): SessionMatch[] {
    const match = toMatch(query)
    if (!match) return []
    const seen = new Set<string>()
    const groups = new Map<string, Row[]>()
    let count = 0
    for (const r of this.matches(match, '')) {
      if (seen.has(r.entry)) continue
      seen.add(r.entry)
      count++
      const list = groups.get(r.session)
      if (list) list.push(r)
      else groups.set(r.session, [r])
    }
    // Finding the matching words takes most of the time, so with many matches only the likeliest of each session are looked at.
    const likely = [...groups.values()].flatMap((list) => (count <= 500 ? list : [...list].sort((a, b) => a.score - b.score).slice(0, perSession * 4)))
    const texts = new Map((this.sql(`SELECT rowid, ${SNIPPETS} FROM search WHERE search MATCH ? AND rowid IN (SELECT value FROM json_each(?))`)
      .all(match, JSON.stringify(likely.map((r) => r.rowid))) as Row[]).map((r) => [r.rowid, r]))
    return [...groups].map(([sessionId, list]) => {
      const hits = list.filter((r) => texts.has(r.rowid)).map((r) => ({ ...toHit({ ...texts.get(r.rowid)!, ...r }), score: r.score as number }))
      hits.sort((a, b) => FIELD_RANK[a.field] - FIELD_RANK[b.field] || a.score - b.score || b.ts - a.ts)
      return { sessionId, best: hits[0]!.field, total: list.length, hits: hits.slice(0, perSession).map(({ score: _, ...hit }) => hit) }
    })
  }

  // The project timeline picks the visible copy of a forked request.
  searchProject(project: string, query: string): SearchHit[] {
    const match = toMatch(query)
    return match ? this.matches(match, SNIPPETS + ',', undefined, project).map(toHit) : []
  }

  /** Every matching request in one session, newest first. */
  searchSession(session: string, query: string): SearchHit[] {
    const match = toMatch(query)
    return match ? this.matches(match, SNIPPETS + ',', session).map(toHit).sort((a, b) => b.seq - a.seq) : []
  }

  /* -------------------------------------------------- documents, settings */

  doc(session: string): SessionDoc | null {
    return this.all<SessionDoc>('SELECT session sessionId, markdown, created_at createdAt, model, entries entryCount FROM docs WHERE session = ?', session)[0] ?? null
  }

  saveDoc(d: SessionDoc): void {
    if (!this.isDeleted(d.sessionId)) this.put('docs', { session: d.sessionId, markdown: d.markdown, created_at: d.createdAt, model: d.model, entries: d.entryCount })
  }

  questions(session: string): Question[] {
    return this.all('SELECT id, session sessionId, question, answer, created_at createdAt FROM questions WHERE session = ? ORDER BY created_at', session)
  }

  saveQuestion(q: Question): void {
    if (!this.isDeleted(q.sessionId)) this.put('questions', { id: q.id, session: q.sessionId, question: q.question, answer: q.answer, created_at: q.createdAt })
  }

  /* ---------------------------------------------------------------- plans */

  plan(project: string): PlanDoc | null {
    const r = this.one('SELECT data FROM plans WHERE project = ?', project)
    return r ? JSON.parse(r.data) : null
  }

  savePlan(project: string, doc: PlanDoc, expected?: PlanDoc | null): number {
    if (expected !== undefined && JSON.stringify(this.plan(project)) !== JSON.stringify(expected)) {
      throw new Error('This plan changed. Check the latest tasks and try again.')
    }
    const updatedAt = Date.now()
    this.put('plans', { project, data: JSON.stringify(doc), updated_at: updatedAt })
    return updatedAt
  }

  plans(): ProjectPlan[] {
    const names = this.customNames()
    const nameFor = this.nameFor(names)
    const order = this.places().get(PROJECTS)
    return this.all('SELECT project, data, updated_at FROM plans').map((r): ProjectPlan => {
      const mapped = !r.project.startsWith('draft:')
      return {
        projectId: r.project, projectName: mapped ? nameFor(r.project) : (names.project.get(r.project) ?? 'Untitled project'), projectPath: mapped ? r.project : null,
        mapped, doc: JSON.parse(r.data), updatedAt: r.updated_at,
      }
    }).sort((a, b) => (order?.get(a.projectId) ?? -1) - (order?.get(b.projectId) ?? -1) || b.updatedAt - a.updatedAt)
  }

  createDraftPlan(id: string, name: string, doc: PlanDoc = EMPTY_PLAN): ProjectPlan {
    const projectName = cleanName(name) || 'Untitled project'
    return this.transaction(() => {
      this.rename('project', id, projectName)
      return { projectId: id, projectName, projectPath: null, mapped: false, doc, updatedAt: this.savePlan(id, doc) }
    })
  }

  private removePlan(id: string): void {
    this.sql('DELETE FROM plans WHERE project = ?').run(id)
    this.sql('DELETE FROM places WHERE list = ? AND id = ?').run(PROJECTS, id)
    this.rename('project', id, '')
  }

  deleteDraftPlan(id: string): void {
    this.transaction(() => this.removePlan(id))
  }

  mapPlanProject(draftId: string, folder: string): ProjectPlan {
    if (!draftId.startsWith('draft:')) throw new Error('Only draft plans can be mapped to a folder.')
    return this.transaction(() => {
      const draft = this.plan(draftId)
      if (!draft) throw new Error('That draft plan was not found.')
      const doc = mergePlanDocs(this.plan(folder), draft)
      const updatedAt = this.savePlan(folder, doc)
      const names = this.customNames().project
      const name = names.get(draftId)
      if (name && !names.has(folder) && name !== projectName(folder)) this.rename('project', folder, name)
      this.removePlan(draftId)
      return { projectId: folder, projectName: this.nameFor(this.customNames())(folder), projectPath: folder, mapped: true, doc, updatedAt }
    })
  }

  /* ------------------------------------------------------ project stories */

  storyRows(project: string): { id: string; createdAt: number; data: StoryData; edited: boolean }[] {
    return this.all('SELECT s.*, (SELECT COUNT(*) FROM story_docs d WHERE d.story = s.id AND d.edited_at IS NOT NULL) edits FROM stories s WHERE project = ? ORDER BY created_at DESC', project)
      .map((r) => ({ id: r.id, createdAt: r.created_at, data: JSON.parse(r.data), edited: r.edits > 0 }))
  }

  storyRow(id: string): { id: string; project: string; createdAt: number; data: StoryData } | null {
    const r = this.one('SELECT * FROM stories WHERE id = ?', id)
    return r ? { id: r.id, project: r.project, createdAt: r.created_at, data: JSON.parse(r.data) } : null
  }

  saveStory(id: string, project: string, createdAt: number, data: StoryData, docs: { kind: StoryDocKind; markdown: string }[]): void {
    this.transaction(() => {
      this.put('stories', { id, project, created_at: createdAt, data: JSON.stringify(data) })
      for (const doc of docs) this.put('story_docs', { story: id, kind: doc.kind, markdown: doc.markdown, written: doc.markdown, edited_at: null })
    })
  }

  updateStory(id: string, change: (data: StoryData) => StoryData): void {
    const row = this.storyRow(id)
    if (row) this.sql('UPDATE stories SET data = ? WHERE id = ?').run(JSON.stringify(change(row.data)), id)
  }

  storyDocs(id: string): StoryDocRow[] {
    return this.all('SELECT kind, markdown, written, edited_at editedAt, (SELECT COUNT(*) FROM story_revisions r WHERE r.story = d.story AND r.kind = d.kind) revisions FROM story_docs d WHERE story = ?', id)
  }

  /** `written` collects everything Claude wrote, which is how your own edits are told apart. The version before is kept. */
  saveStoryDoc(id: string, kind: StoryDocKind, markdown: string, written: string, editedAt: number | null): void {
    if (!this.storyRow(id)) return
    this.transaction(() => {
      this.sql('INSERT INTO story_revisions (story, kind, markdown, written, edited_at) SELECT story, kind, markdown, written, edited_at FROM story_docs WHERE story = ? AND kind = ?').run(id, kind)
      this.put('story_docs', { story: id, kind, markdown, written, edited_at: editedAt })
    })
  }

  undoStoryDoc(id: string, kind: StoryDocKind): boolean {
    return this.transaction(() => {
      const last = this.one('SELECT * FROM story_revisions WHERE story = ? AND kind = ? ORDER BY id DESC LIMIT 1', id, kind)
      if (!last) return false
      this.put('story_docs', { story: id, kind, markdown: last.markdown, written: last.written, edited_at: last.edited_at })
      this.sql('DELETE FROM story_revisions WHERE id = ?').run(last.id)
      return true
    })
  }

  deleteStory(id: string): void {
    this.transaction(() => {
      for (const [table, column] of [['stories', 'id'], ['story_docs', 'story'], ['story_revisions', 'story']]) this.sql(`DELETE FROM ${table} WHERE ${column} = ?`).run(id)
    })
  }

  /** What Claude noted about a part of the history. Kept so a stopped or repeated run does not pay for it twice. */
  remembered(key: string): string | null {
    const row = this.one('SELECT value FROM story_cache WHERE key = ?', key)
    if (row) this.sql('UPDATE story_cache SET used_at = ? WHERE key = ?').run(Date.now(), key)
    return row?.value ?? null
  }

  projectPrs(project: string): { fetchedAt: number | null; prs: PullRequestNews[]; error: string | null } | null {
    const row = this.one('SELECT fetched_at, data, error FROM project_prs WHERE project = ?', project)
    return row ? { fetchedAt: row.fetched_at || null, prs: parseList(row.data), error: row.error } : null
  }

  saveProjectPrs(project: string, prs: PullRequestNews[], error: string | null): number | null {
    const fetchedAt = error === null ? Date.now() : (this.projectPrs(project)?.fetchedAt ?? null)
    this.put('project_prs', { project, fetched_at: fetchedAt ?? 0, data: JSON.stringify(prs), error })
    return fetchedAt
  }

  /** Sessions touching commit/PR strings in command outputs (used to link git history back to Buildlog requests). */
  sessionCommandHistory(sessionIds: string[]): { session: string; entry: string; ts: number; command: string; output: string }[] {
    return this.all(`SELECT * FROM (SELECT session, entry, ts, COALESCE(title, description, '') command, COALESCE(output, result, '') output FROM activities WHERE session IN (SELECT value FROM json_each(?)))
      WHERE command LIKE '%git %' OR output LIKE '%pull/%' OR command LIKE '%gh pr%'`, JSON.stringify(sessionIds))
  }

  remember(key: string, value: string): void {
    this.put('story_cache', { key, value, used_at: Date.now() })
    this.sql('DELETE FROM story_cache WHERE used_at < ?').run(Date.now() - 180 * 86_400_000)
  }

  /** Sessions filed under other folders that changed files inside this one. */
  sessionsTouching(folder: string): { session: string; files: number }[] {
    const inside = `${folder.replace(/[\\%_]/g, '\\$&')}/%`
    return this.all("SELECT f.session, COUNT(DISTINCT f.path) files FROM files f JOIN sessions s ON s.id = f.session WHERE s.project <> ? AND f.path LIKE ? ESCAPE '\\' GROUP BY f.session", folder, inside)
  }

  /** Things Claude Code said about the account, kept next to the settings. */
  private note<T>(key: string): T | null {
    const row = this.one('SELECT value FROM settings WHERE key = ?', `claude:${key}`)
    return row ? JSON.parse(row.value) : null
  }

  private saveNote(key: string, value: unknown): void {
    this.put('settings', { key: `claude:${key}`, value: JSON.stringify(value) })
  }

  limits = (): PlanLimits | null => this.note('limits')
  saveLimits = (limits: PlanLimits): void => this.saveNote('limits', limits)
  /** Claude's are kept where they always were. */
  providerLimits = (): ProviderLimits => {
    const claude = this.limits()
    return { ...this.note<ProviderLimits>('provider-limits'), ...(claude && { claude }) }
  }
  saveProviderLimits = ({ claude, ...others }: ProviderLimits): void => {
    if (claude) this.saveLimits(claude)
    if (Object.keys(others).length) this.saveNote('provider-limits', { ...this.note<ProviderLimits>('provider-limits'), ...others })
  }
  windows = (): Record<string, number> => this.note('windows') ?? {}
  prefs = (): Record<string, string> => this.note('prefs') ?? {}
  savePrefs = (prefs: Record<string, string>): void => this.saveNote('prefs', prefs)
  saveWindow(model: string, size: number): void {
    const known = this.windows()
    if (known[model] !== size) this.saveNote('windows', { ...known, [model]: size })
  }

  settings(): Settings {
    const saved = Object.fromEntries(this.all("SELECT key, value FROM settings WHERE key NOT LIKE 'claude:%'").map((r) => [r.key, JSON.parse(r.value)]))
    return {
      theme: 'system', startPage: 'plans', summary: true, autoSync: true, extraRoots: [], chat: DEFAULT_CHAT, chatModels: DEFAULT_MODELS,
      ...saved,
      ...(saved.theme && { theme: knownTheme(saved.theme) }),
      ...(saved.startPage !== 'plans' && saved.startPage !== 'sessions' && { startPage: 'plans' }),
    }
  }

  saveSettings(patch: Partial<Settings>): Settings {
    for (const [key, value] of Object.entries(patch)) this.put('settings', { key, value: JSON.stringify(value) })
    return this.settings()
  }

  info(): Omit<DataInfo, 'databaseBytes'> {
    const count = (table: string): number => this.one(`SELECT COUNT(*) n FROM ${table}`)!.n
    return { databasePath: this.path, sessionCount: count('sessions'), entryCount: count('entries'), deletedCount: count('deleted') }
  }
}

function projectName(path: string): string {
  return basename(path.replace(/\\/g, '/')) || path || 'Unknown project'
}

const STRENGTH: Record<Evidence, number> = { verified: 3, snapshot: 2, inferred: 1 }

/** Several edits to one file in one request read as a single change. */
export function mergeKinds(kinds: FileChangeKind[]): FileChangeKind {
  if (kinds.at(-1) === 'deleted') return 'deleted'
  return kinds[0] === 'created' ? 'created' : 'modified'
}

function mergeFiles(rows: Row[]): Row[] {
  const merged = new Map<string, Row>()
  const kinds = new Map<string, FileChangeKind[]>()
  for (const row of rows) {
    kinds.set(row.path, [...(kinds.get(row.path) ?? []), row.kind])
    const known = merged.get(row.path)
    if (!known) merged.set(row.path, { ...row })
    else {
      known.adds = (known.adds ?? 0) + (row.adds ?? 0)
      known.dels = (known.dels ?? 0) + (row.dels ?? 0)
      known.kind = mergeKinds(kinds.get(row.path)!)
      if (STRENGTH[row.evidence as Evidence] > STRENGTH[known.evidence as Evidence]) known.evidence = row.evidence
    }
  }
  return [...merged.values()]
}

/** Every word has to be there, at least as the start of a word. Quotes are escaped, so nothing typed can break the query. */
const toMatch = (query: string): string => searchTerms(query).map((term) => `"${term}"*`).join(' ')
