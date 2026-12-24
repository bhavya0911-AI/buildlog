import { NO_PROJECT, type Activity, type ChangeType, type Decision, type FileChange, type Point, type SummarySource } from '@shared/types'
import { classifyChange, madeChanges } from './classify'
import { linkResolutions, type RawEntry, type SessionMeta } from './parser'
import type { TokenUse } from '@shared/usage'
import { redact } from '@shared/redact'
import { clip, extractPoints, leadSentences, noteFromPatch, noteFromText, stripMarkdown } from './text'

export interface FinalEntry {
  id: string
  seq: number
  kind: RawEntry['kind']
  ts: number
  endTs: number
  prompt: string
  imageCount: number
  queued: boolean
  rewound: boolean
  interrupted: boolean
  failed: boolean
  finished: boolean
  /** False for slash commands that only changed a Claude Code setting. */
  counted: boolean
  summary: string
  summarySource: SummarySource
  types: ChangeType[]
  report: string | null
  narrative: string
  points: Point[]
  decisions: Decision[]
  files: FileChange[]
  activities: Activity[]
  tokens: TokenUse
  models?: string[]
  agents: Record<string, string>
}

export function projectPath(meta: SessionMeta, fallback: string): string {
  const cwd = meta.relocatedCwd ?? meta.firstCwd ?? fallback
  // Worktrees belong to the project they were made from.
  return cwd.replace(/[\\/]\.claude[\\/]worktrees[\\/][^\\/]+.*$/, '').replace(/(?<=.)[\\/]$/, '')
}

/** One-off folders the Claude app and similar tools create when no project was chosen. */
export function projectKey(path: string): string {
  return /[\\/]scratch-workspaces[\\/]|[\\/]\.t3[\\/]scratch[\\/]/.test(path) ? NO_PROJECT : path
}

function relativeTo(path: string, roots: (string | null | undefined)[], home: string): string {
  for (const root of roots) {
    if (!root) continue
    const tree = /^(.*[\\/]\.claude[\\/]worktrees[\\/][^\\/]+)[\\/]/.exec(path)?.[1]
    for (const base of tree ? [tree, root] : [root]) {
      if (path.startsWith(`${base}/`) || path.startsWith(`${base}\\`)) return path.slice(base.length + 1)
    }
  }
  return home && path.startsWith(home) ? `~${path.slice(home.length)}` : path
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

function activitySummary(files: FileChange[], activities: Activity[]): string {
  const count = (kind: FileChange['kind']) => new Set(files.filter((f) => f.kind === kind).map((f) => f.path)).size
  const parts = ([['created', 'created'], ['changed', 'modified'], ['deleted', 'deleted']] as const).flatMap(([did, kind]) => (count(kind) ? [`${did} ${plural(count(kind), 'file')}`] : []))
  const commands = activities.filter((a) => !a.routine && a.tool === 'Bash').length
  if (commands) parts.push(`ran ${plural(commands, 'command')}`)
  if (!parts.length && activities.length) parts.push(`took ${plural(activities.length, 'step')} without changing files`)
  const text = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : (parts[0] ?? '')
  return text ? `${text[0]!.toUpperCase()}${text.slice(1)}.` : ''
}

export function finalizeEntry(raw: RawEntry, roots: string[], home: string): FinalEntry {
  const texts = raw.texts.map((t) => redact(t.text))
  const report = texts.at(-1) ?? null

  const files = raw.files.map((file): FileChange => {
    const displayPath = relativeTo(file.path, roots, home)
    const basename = file.path.split(/[\\/]/).at(-1)!
    const patch = file.patch ? redact(file.patch) : null
    const said = noteFromText(texts, basename)
    const derived = patch ? noteFromPatch(patch, file.path) : null
    return { ...file, displayPath, patch, note: said ?? derived, noteSource: said ? 'claude' : derived ? 'diff' : null }
  })

  const clean = (text: string | null) => (text === null ? null : redact(text))
  const activities = raw.activities.map((a): Activity => ({ ...a, title: redact(a.title), output: clean(a.output), result: clean(a.result), description: clean(a.description) }))
  linkResolutions(activities)
  for (const activity of activities) {
    if (activity.outcome !== 'error' || activity.resolvedBy || activity.kind !== 'file') continue
    activity.resolvedBy = raw.files.find((f) => f.ts > activity.ts && activity.title.endsWith(f.path))?.id ?? null
  }

  const points = report && madeChanges(files, activities) ? extractPoints(report) : []
  const recap = raw.recap ? redact(raw.recap) : null

  const said = raw.failure ? clip(redact(raw.failure), 260) : recap ? clip(stripMarkdown(recap), 320) : report ? leadSentences(report) : ''
  const summary = said || activitySummary(files, activities)
  const summarySource: SummarySource = said ? 'claude' : summary ? 'activity' : 'none'

  const prompt = redact(raw.prompt)
  return {
    id: raw.id, seq: raw.seq, kind: raw.kind, ts: raw.ts, endTs: raw.endTs, prompt, imageCount: raw.images, queued: raw.queued,
    rewound: raw.rewound, interrupted: raw.interrupted, failed: raw.failure !== null, finished: raw.finished || raw.kind === 'shell',
    counted: raw.kind === 'prompt' || (raw.kind === 'command' && (raw.replies > 0 || raw.prompt.includes(' '))),
    summary, summarySource, types: classifyChange(prompt, files, activities, points), report, narrative: texts.join('\n\n'), points,
    decisions: raw.decisions.map((d) => ({ question: redact(d.question), answer: redact(d.answer), ...(d.options && { options: d.options.map(redact) }) })), files, activities, tokens: raw.tokens, ...(raw.models?.length && { models: raw.models }), agents: raw.agents,
  }
}
