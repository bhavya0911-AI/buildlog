import { existsSync } from 'node:fs'
import { errorText } from '@shared/error'
import type { ChangeKind, GitCommitNews, ProjectNews, ProjectSummary, PullRequestNews } from '@shared/types'
import type { Store } from './db'
import { run } from './process'
import { whatsNew } from './whats-new'

const DEFAULT_LIMIT = 120
const MAX_LIMIT = 600
const PR_LIMIT = 40
const TWO_HOURS = 2 * 3_600_000
const LOG_FORMAT = '%x1e%H%x1f%h%x1f%an%x1f%at%x1f%s%x1f%b%x1d'
const PR_FIELDS = 'number,title,body,state,isDraft,url,author,headRefName,baseRefName,createdAt,updatedAt,mergedAt,mergeCommit,additions,deletions,changedFiles,commits'
const DEFAULT_BRANCHES = new Set(['main', 'master', 'develop'])

type Exec = (file: string, args: string[], cwd: string, timeout: number) => Promise<string>

const command: Exec = async (file, args, cwd, timeout) => {
  const { ok, missing, stdout, stderr, error } = await run(file, args, timeout, cwd)
  if (!ok) throw Object.assign(new Error(stderr.trim() || error || `${file} exited with an error`), missing && { code: 'ENOENT' })
  return stdout
}

export function classifyChangeKind(title: string, files: string[] = []): ChangeKind {
  const lower = title.trim().toLowerCase()
  if (/^(?:fix|bugfix|hotfix|revert|patch)(?:\([^)]+\))?[:!\s]|\b(?:fix(?:es|ed)?|bug|crash(?:es|ed)?|broken|regression|prevent(?:s|ed)?|nested transaction)\b/.test(lower)) return 'fixed'
  if (/^(?:remove|drop|delete|deprecate|prune|strip)(?:\([^)]+\))?[:!\s]/.test(lower)) return 'removed'
  const looks = /^(?:style|design|ui|ux|theme)(?:\([^)]+\))?[:!\s]|\b(?:dark mode|light mode|theme(?:d|s)?|colou?r(?:s|ing)?|limit rings?|widget styling|layout|css|restyle)\b/
  return looks.test(lower) || (files.length > 0 && files.every((f) => /\.(?:css|svg|png|woff2?)$/i.test(f))) ? 'design' : 'new'
}

const extractPrNumbers = (text: string): number[] => [...new Set([...text.matchAll(/(?:\(#|pull request #|pr #|merge #)(\d{1,6})\b/gi)].map((m) => Number(m[1])))].filter((n) => n > 0)

const UNLINKED = { sessionId: null, sessionTitle: null, entryId: null }

/** Parses `git log --format=<LOG_FORMAT> --numstat` output into structured commits, newest first. */
export function parseGitLog(raw: string): GitCommitNews[] {
  return raw.split('\x1e').flatMap((record): GitCommitNews[] => {
    const [header = '', stats] = record.trim().split('\x1d')
    const [hash = '', shortHash = '', author = '', seconds = '', subject = '', body = ''] = header.split('\x1f').map((part) => part.trim())
    if (stats === undefined || !hash || !subject) return []
    const rows = stats.split('\n').map((line) => line.trim().split('\t')).filter((parts) => parts.length >= 3)
    // Binary files have a dash for their counts.
    const sum = (at: 0 | 1) => rows.reduce((n, parts) => n + (Number(parts[at]) || 0), 0)
    const files = rows.map((parts) => parts.slice(2).join('\t').trim()).filter(Boolean)
    return [{
      hash, shortHash: shortHash || hash.slice(0, 7), author, ts: (Number(seconds) || 0) * 1000, subject, body, kind: classifyChangeKind(subject, files), files,
      additions: sum(0), deletions: sum(1), prNumbers: extractPrNumbers(`${subject}\n${body}`), ...UNLINKED,
    }]
  })
}

type SessionMatchIndex = ReturnType<typeof buildSessionIndex>

/** A path, and its name alone: tools do not always give the whole of it. */
const pathNames = (path: string) => [path, path.split('/').pop() ?? path]

function buildSessionIndex(store: Store, project: ProjectSummary) {
  return {
    commands: store.sessionCommandHistory(project.sessions.map((s) => s.id)).map((row) => ({
      ...row, lower: `${row.command}\n${row.output}`.toLowerCase(),
      isCommitCmd: /\bgit\s+(?:[a-z-]+\s+)*(?:commit|cherry-pick|merge)\b/i.test(row.command) || /^\[[^\]]+\s+[0-9a-f]{7,}\]/m.test(row.output),
      isPrCmd: /\bgh\s+pr\s+(?:create|merge)\b/i.test(row.command) || /github\.com\/[^/\s]+\/[^/\s]+\/pull\/\d+/i.test(row.output),
    })),
    sessions: new Map(project.sessions.map((s) => [s.id, {
      ...s, entries: store.entries(s.id).filter((e) => e.kind === 'prompt' && e.counted && !e.rewound).map((e) => ({ id: e.id, ts: e.ts, files: new Set(e.files.flatMap((f) => pathNames(f.displayPath))) })),
    }])),
  }
}

function linkCommit(commit: GitCommitNews, { commands, sessions }: SessionMatchIndex): GitCommitNews {
  const subject = commit.subject.slice(0, 28).toLowerCase()
  const hash = commit.shortHash.toLowerCase()
  const away = (c: { ts: number }) => Math.abs(c.ts - commit.ts)
  // 1. Exact commit command output near the commit timestamp (ignores unrelated later `git log` commands).
  const [hit] = commands.filter((c) => c.isCommitCmd && away(c) <= TWO_HOURS && ((hash.length >= 6 && c.lower.includes(hash)) || (subject.length >= 12 && c.command.toLowerCase().includes(subject))))
    .sort((a, b) => away(a) - away(b))
  if (hit) return { ...commit, sessionId: hit.session, sessionTitle: sessions.get(hit.session)?.title ?? null, entryId: hit.entry }

  // 2. Fallback requires active session time window AND at least one overlapping file.
  const files = [...new Set(commit.files.flatMap(pathNames))]
  let best = { score: -Infinity, link: {} }
  for (const s of sessions.values()) {
    if (commit.ts < s.startedAt - 60_000 || commit.ts > s.updatedAt + 15 * 60_000) continue
    for (const e of s.entries) {
      const overlap = e.ts > commit.ts + 2 * 60_000 ? 0 : files.filter((f) => e.files.has(f)).length
      const score = overlap * 1000 - away(e) / 60_000
      if (overlap && score > best.score) best = { score, link: { sessionId: s.id, sessionTitle: s.title, entryId: e.id } }
    }
  }
  return { ...commit, ...best.link }
}

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '')
const moment = (value: unknown) => Date.parse(text(value)) || 0

function mapRawPr(raw: any): PullRequestNews {
  const [createdAt, updatedAt, mergedAt] = [moment(raw.createdAt), moment(raw.updatedAt), moment(raw.mergedAt) || null]
  const ts = mergedAt || updatedAt || createdAt
  const title = typeof raw.title === 'string' ? raw.title.trim() : `PR #${raw.number}`
  const commits = (Array.isArray(raw.commits) ? raw.commits : []).flatMap((c: any): GitCommitNews[] => {
    const [hash, subject] = [text(c?.oid), text(c?.messageHeadline)]
    return hash && subject ? [{
      hash, shortHash: hash.slice(0, 7), author: c.authors?.[0]?.name || c.authors?.[0]?.login || raw.author?.login || '', ts: moment(c.authoredDate) || ts, subject, body: text(c.messageBody),
      kind: classifyChangeKind(subject), files: [], additions: 0, deletions: 0, prNumbers: [Number(raw.number)], ...UNLINKED,
    }] : []
  })
  return {
    number: Number(raw.number), title, body: text(raw.body), state: raw.state === 'MERGED' || raw.state === 'CLOSED' ? raw.state : 'OPEN', isDraft: Boolean(raw.isDraft), url: text(raw.url),
    author: raw.author?.login || raw.author?.name || '', headBranch: text(raw.headRefName), baseBranch: text(raw.baseRefName), createdAt, updatedAt, mergedAt, ts, kind: classifyChangeKind(title),
    mergeCommitHash: text(raw.mergeCommit?.oid) || null, additions: Number(raw.additions) || 0, deletions: Number(raw.deletions) || 0, changedFiles: Number(raw.changedFiles) || 0, commits, ...UNLINKED,
  }
}

type CachedPrs = { fetchedAt: number | null; prs: PullRequestNews[]; error: string | null }

function combineGitAndPrs({ commits, hasMore }: GitRead, cached: CachedPrs, index: SessionMatchIndex): ProjectNews {
  const local = commits.map((c) => linkCommit(c, index))
  const byHash = new Map(local.flatMap((c) => [[c.shortHash, c], [c.hash, c]]))
  const claimed = new Set<string>()

  const prs = cached.prs.map((pr) => {
    const own = new Map<string, GitCommitNews>()
    const claim = (commit: GitCommitNews, shown = true) => {
      claimed.add(commit.hash)
      if (shown && !own.has(commit.hash)) own.set(commit.hash, commit)
    }
    for (const c of pr.commits) claim(byHash.get(c.hash) ?? byHash.get(c.shortHash) ?? linkCommit(c, index))
    const merge = pr.mergeCommitHash && (byHash.get(pr.mergeCommitHash) ?? byHash.get(pr.mergeCommitHash.slice(0, 7)))
    if (merge) claim(merge, !/^merge pull request #\d+/i.test(merge.subject))
    for (const c of local) if (c.prNumbers.includes(pr.number)) claim(c)
    const list = [...own.values()].sort((a, b) => b.ts - a.ts)
    return { ...pr, commits: list, ...linkPr(pr, list, index) }
  }).sort((a, b) => b.ts - a.ts || b.number - a.number)

  return { mode: 'git', isGitRepo: true, prs, commits: local.filter((c) => !claimed.has(c.hash)), changes: [], hasMore, fetchedAt: cached.fetchedAt, prError: cached.error }
}

/** The session and request a pull request came from, all from the first match there is. */
function linkPr(pr: PullRequestNews, commits: GitCommitNews[], { commands, sessions }: SessionMatchIndex) {
  const commit = commits.find((c) => c.sessionId)
  if (commit) return { sessionId: commit.sessionId, sessionTitle: commit.sessionTitle, entryId: commit.entryId }
  const made = commands.find((c) => c.isPrCmd && pr.url && c.lower.includes(pr.url.toLowerCase()))
  if (made) return { sessionId: made.session, sessionTitle: sessions.get(made.session)?.title ?? null, entryId: made.entry }
  const branch = pr.headBranch && !DEFAULT_BRANCHES.has(pr.headBranch) && [...sessions.values()].find((s) => s.gitBranch === pr.headBranch)
  return branch ? { sessionId: branch.id, sessionTitle: branch.title, entryId: null } : UNLINKED
}

interface GitRead { head: string; commits: GitCommitNews[]; hasMore: boolean }

/** The commits behind a HEAD never change, so the log is only read again once it moves. Null outside a Git repository. */
async function readGitCommits(project: string, cwd: string, limit: number, exec: Exec): Promise<GitRead | null> {
  let head: string
  try {
    head = (await exec('git', ['rev-parse', 'HEAD'], cwd, 3_000)).trim()
  } catch {
    return exec('git', ['rev-parse', '--is-inside-work-tree'], cwd, 3_000).then(() => ({ head: 'EMPTY', commits: [], hasMore: false }), () => null)
  }
  const key = JSON.stringify([cwd, head, limit])
  const known = commitCache.get(project)
  if (known?.key === key) return remember(commitCache, project, known).read
  try {
    const parsed = parseGitLog(await exec('git', ['log', head, '-n', String(limit + 1), '--no-merges', '--date=unix', `--format=${LOG_FORMAT}`, '--numstat'], cwd, 8_000))
    return remember(commitCache, project, { key, read: { head, commits: parsed.slice(0, limit), hasMore: parsed.length > limit } }).read
  } catch (error) {
    // Not the same as a repository without commits, so it is never shown or kept as one.
    throw new Error(`The Git history could not be read. ${errorText(error).split('\n')[0]}`.trim())
  }
}

function formatGhError(error: unknown): string {
  const err = error as NodeJS.ErrnoException
  if (err?.code === 'ENOENT') return 'GitHub CLI (`gh`) is not installed. Showing local commits only.'
  const msg = (err?.message || '').trim()
  if (/not logged into any github|gh auth login|authentication/i.test(msg)) return 'Sign in with `gh auth login` to sync pull requests.'
  if (/not a git repository|none of the git remotes configured/i.test(msg)) return 'No GitHub remote found for this folder.'
  return msg.split('\n')[0] || 'Could not sync pull requests from GitHub.'
}

/** Projects whose history is kept in memory. The one used longest ago makes room for the next. */
const KEEP = 8
const commitCache = new Map<string, { key: string; read: GitRead }>()
const newsCache = new Map<string, { key: string; value: ProjectNews }>()
function remember<T>(cache: Map<string, T>, project: string, value: T): T {
  cache.delete(project)
  cache.set(project, value)
  if (cache.size > KEEP) cache.delete(cache.keys().next().value!)
  return value
}
export function forgetNews(project: string): void {
  commitCache.delete(project)
  newsCache.delete(project)
}

/** Local commits + cached GitHub PRs (or session summary fallback for non-git folders). `fetch` asks GitHub for its pull requests first. */
export async function projectNews(store: Store, project: ProjectSummary, requestedLimit = DEFAULT_LIMIT, exec = command, fetch = false): Promise<ProjectNews> {
  const limit = Math.max(20, Math.min(MAX_LIMIT, Math.trunc(requestedLimit)))
  const read = existsSync(project.path) ? await readGitCommits(project.id, project.path, limit, exec) : null
  if (!read) return { mode: 'sessions', isGitRepo: false, prs: [], commits: [], changes: whatsNew(store, project), hasMore: false, fetchedAt: null, prError: null }
  if (fetch) await fetchPrs(store, project, exec)
  const cached = store.projectPrs(project.id) ?? { fetchedAt: null, prs: [], error: null }
  const key = JSON.stringify([project.path, read.head, limit, project.updatedAt, project.sessions.length, cached.fetchedAt, cached.error, cached.prs.length])
  const hit = newsCache.get(project.id)
  return remember(newsCache, project.id, hit?.key === key ? hit : { key, value: combineGitAndPrs(read, cached, buildSessionIndex(store, project)) }).value
}

export const syncProjectNews = (store: Store, project: ProjectSummary, limit?: number, exec?: Exec): Promise<ProjectNews> => projectNews(store, project, limit, exec, true)

/** Keeps what `gh pr list` says, or why it said nothing next to what it said before. */
async function fetchPrs(store: Store, project: ProjectSummary, exec: Exec): Promise<void> {
  let prs = store.projectPrs(project.id)?.prs ?? []
  let error: string | null = null
  try {
    const list = JSON.parse(await exec('gh', ['pr', 'list', '--state', 'all', '--limit', String(PR_LIMIT), '--json', PR_FIELDS], project.path, 15_000))
    if (Array.isArray(list)) prs = list.map(mapRawPr)
  } catch (problem) {
    error = formatGhError(problem)
  }
  store.saveProjectPrs(project.id, prs, error)
}
