import type { EntryDetail, EntrySummary, FileChange, SessionSummary } from '@shared/types'
import { mergeKinds, type Store } from './db'
import { redact } from '@shared/redact'

const two = (n: number) => String(n).padStart(2, '0')
const day = (ts: number) => new Date(ts).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
const time = (ts: number) => `${two(new Date(ts).getHours())}:${two(new Date(ts).getMinutes())}`
const EVIDENCE = { verified: 'verified', snapshot: 'verified from file history', inferred: 'inferred from a command' } as const
const STATUS = { done: 'Completed', working: 'In progress', interrupted: 'Stopped before finishing', failed: 'Failed' } as const
const HEADINGS = { feature: 'Features implemented', improvement: 'Improvements', fix: 'Bugs fixed', decision: 'Decisions and approach' } as const

const quote = (text: string) => text.split('\n').map((line) => (line ? `> ${line}` : '>')).join('\n')
const cell = (text: string) => text.replace(/\|/g, '\\|').replace(/\s+/g, ' ')
/** A code span that survives backticks in the text. */
const code = (text: string) => {
  const line = text.replace(/\s+/g, ' ').trim()
  const fence = '`'.repeat(Math.max(0, ...(line.match(/`+/g) ?? []).map((m) => m.length)) + 1)
  return fence.length > 1 ? `${fence} ${line} ${fence}` : `\`${line}\``
}
const counts = (f: { additions: number | null; deletions: number | null }) => (f.additions === null ? '' : ` (+${f.additions} −${f.deletions ?? 0})`)

export interface MergedFile {
  path: string
  kind: FileChange['kind']
  evidence: FileChange['evidence']
  additions: number | null
  deletions: number | null
  notes: string[]
  requests: number[]
}

/** One row per file, across any number of changes. */
export function mergeChanges(changes: { file: FileChange; seq: number }[]): MergedFile[] {
  const groups = new Map<string, { file: FileChange; seq: number }[]>()
  for (const change of changes) groups.set(change.file.path, [...(groups.get(change.file.path) ?? []), change])
  const rank = { inferred: 0, snapshot: 1, verified: 2 }
  return [...groups.values()].map((group) => {
    const known = group.filter(({ file }) => file.additions !== null)
    return {
      path: group[0]!.file.displayPath,
      kind: mergeKinds(group.map(({ file }) => file.kind)),
      evidence: group.map(({ file }) => file.evidence).sort((a, b) => rank[b] - rank[a])[0]!,
      additions: known.length ? known.reduce((n, { file }) => n + file.additions!, 0) : null,
      deletions: known.length ? known.reduce((n, { file }) => n + (file.deletions ?? 0), 0) : null,
      notes: [...new Set(group.map(({ file }) => file.note).filter((n): n is string => !!n))],
      requests: [...new Set(group.map(({ seq }) => seq))],
    }
  }).sort((a, b) => a.path.localeCompare(b.path))
}

function entryMarkdown(entry: EntrySummary, detail: EntryDetail): string {
  const out = [`#### ${entry.seq}. ${time(entry.ts)}`, '', '**Request**', '', detail.prompt ? quote(detail.prompt) : '> (image only)', '']
  const facts = [STATUS[entry.status], `label: ${entry.label} (inferred)`, entry.imageCount && `${entry.imageCount} image${entry.imageCount > 1 ? 's' : ''} attached`, entry.rewound && 'later rewound'].filter(Boolean)
  out.push(`_${facts.join(', ')}_`, '')
  if (entry.summary) out.push('**What Claude did**', '', entry.summary, '')
  for (const kind of ['feature', 'improvement', 'fix', 'decision'] as const) {
    const points = detail.points.filter((p) => p.kind === kind)
    const answers = kind === 'decision' ? detail.decisions : []
    if (points.length || answers.length) out.push(`**${HEADINGS[kind]}**`, '', ...points.map((p) => `- ${p.text}`), ...answers.map((d) => `- ${d.question} You answered: ${d.answer}`), '')
  }
  const files = mergeChanges(detail.files.map((file) => ({ file, seq: entry.seq })))
  if (files.length) out.push('**Files changed**', '', ...files.map((f) => `- ${f.kind[0]!.toUpperCase()}${f.kind.slice(1)} ${code(f.path)}${counts(f)}, ${EVIDENCE[f.evidence]}${f.notes.length ? `. ${f.notes.at(-1)}` : ''}`), '')
  const commands = detail.activities.filter((a) => !a.routine)
  if (commands.length) {
    out.push('**Commands and results**', '')
    for (const a of commands) {
      const outcome = { ok: 'succeeded', error: 'failed', denied: 'not allowed', interrupted: 'interrupted', unknown: 'result not recorded' }[a.outcome]
      out.push(`- ${code(a.title.length > 300 ? `${a.title.slice(0, 300)}…` : a.title)}: ${outcome}${a.result ? `. ${a.result}` : ''}${a.outcome === 'error' && a.resolvedBy ? ' (a later attempt succeeded)' : ''}`)
    }
    out.push('')
  }
  return out.join('\n')
}

export function toMarkdown(store: Store, session: SessionSummary): string {
  const entries = store.entries(session.id)
  const details = new Map(entries.map((e) => [e.id, store.entry(session.id, e.id)!]))
  const files = mergeChanges(entries.flatMap((e) => details.get(e.id)!.files.map((file) => ({ file, seq: e.seq }))))
  const doc = store.doc(session.id)
  const out = [
    `# ${session.title}`, '',
    `| | |`, `|---|---|`,
    `| Project | ${cell(session.projectName)} (${code(session.projectId)}) |`,
    `| Started | ${day(session.startedAt)}, ${time(session.startedAt)} |`,
    `| Last activity | ${day(session.updatedAt)}, ${time(session.updatedAt)} |`,
    `| Requests | ${session.promptCount} |`, `| Files changed | ${files.length} |`,
    `| Session ID | ${code(session.id)} |`, '',
    'Files marked "verified" are proven by recorded tool results or file history. Files marked "inferred" were worked out from the text of a shell command. Summaries quote or shorten Claude\'s own messages.', '',
  ]
  if (doc) out.push('## Documentation by Claude', '', `_Generated ${day(doc.createdAt)} from the recorded history._`, '', doc.markdown.replace(/^(#{1,4}) /gm, '##$1 ').replace(/^#{7,}/gm, '######'), '')
  if (files.length) {
    out.push('## All files changed', '', '| File | Change | Lines | Evidence | Requests |', '|---|---|---|---|---|')
    for (const f of files) out.push(`| ${cell(code(f.path))} | ${f.kind} | ${f.additions === null ? 'not recorded' : `+${f.additions} −${f.deletions}`} | ${EVIDENCE[f.evidence]} | ${f.requests.map((n) => `#${n}`).join(', ')} |`)
    out.push('')
  }
  out.push('## Timeline', '')
  let current = ''
  for (const entry of entries) {
    if (day(entry.ts) !== current) out.push(`### ${(current = day(entry.ts))}`, '')
    out.push(entryMarkdown(entry, details.get(entry.id)!))
  }
  return `${redact(out.join('\n')).trimEnd()}\n`
}

export function toJson(store: Store, session: SessionSummary): string {
  const entries = store.entries(session.id)
  const iso = (ts: number) => new Date(ts).toISOString()
  const all: { file: FileChange; seq: number }[] = []
  const requests = entries.map((entry) => {
    const detail = store.entry(session.id, entry.id)!
    all.push(...detail.files.map((file) => ({ file, seq: entry.seq })))
    return {
      number: entry.seq, id: entry.id, kind: entry.kind, startedAt: iso(entry.ts), endedAt: iso(entry.endTs), status: entry.status, rewound: entry.rewound, prompt: detail.prompt, images: entry.imageCount,
      summary: entry.summary, summarySource: entry.summarySource, label: { value: entry.label, evidence: 'inferred' }, changeTypes: { values: entry.types, evidence: 'inferred' }, claudeReport: detail.report, points: detail.points, decisions: detail.decisions,
      files: detail.files.map(({ ts, displayPath, path, agentId, id, ...file }) => ({ path: displayPath, absolutePath: path, changedAt: iso(ts), ...file, subagent: agentId })),
      activities: detail.activities.map(({ ts, agentId, ...a }) => ({ ...a, startedAt: iso(ts), subagent: agentId })),
    }
  })
  const doc = store.doc(session.id)
  return `${JSON.stringify({
    format: 'buildlog.session', formatVersion: 1, exportedAt: iso(Date.now()),
    session: { id: session.id, title: session.title, project: session.projectName, projectPath: session.projectId, startedAt: iso(session.startedAt), updatedAt: iso(session.updatedAt), requestCount: session.promptCount, claudeCodeVersion: session.claudeVersion, gitBranch: session.gitBranch, forkedFrom: session.forkedFrom },
    files: mergeChanges(all), requests, documentation: doc ? { markdown: doc.markdown, generatedAt: iso(doc.createdAt), model: doc.model } : null,
  }, null, 2)}\n`
}

export function exportName(session: SessionSummary, extension: string): string {
  const slug = `${session.projectName} ${session.title}`.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 70).replace(/-+$/, '')
  return `${slug || 'session'}-buildlog.${extension}`
}
