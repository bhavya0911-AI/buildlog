import { citedIn, withoutCitations } from '@shared/sections'
import type { Story, StoryDocKind, StoryExport } from '@shared/types'
import type { Store } from '../db'
import { redact } from '@shared/redact'

const NAMES: Record<StoryDocKind, string> = { journey: 'development-story', case: 'case-study', interview: 'interview-notes' }
const two = (n: number) => String(n).padStart(2, '0')
const when = (ts: number) => `${new Date(ts).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}, ${two(new Date(ts).getHours())}:${two(new Date(ts).getMinutes())}`
const quote = (text: string) => text.split('\n').map((line) => (line ? `> ${line}` : '>')).join('\n')
const BY = { you: 'my decision', claude: 'suggested or made by Claude', both: 'worked out together' } as const
const BASIS = { said: 'I said so', shown: 'shown in the conversation', interpreted: 'an interpretation' } as const
const SUPPORT = { tested: 'backed by a test or result', judgement: 'a judgement call', unclear: 'grounds not recorded' } as const
const cite = (refs: number[]) => (refs.length ? ` [${refs.map((n) => `#${n}`).join(', ')}]` : '')

/** The requests behind a document, in full, so every reference can be followed outside the app. */
function sourceList(store: Store, story: Story, numbers: number[]): string {
  const wanted = new Set(numbers)
  const out: string[] = ['## Sources', '', 'Each number is a request in the original Claude Code sessions.', '']
  for (const ref of story.refs) {
    if (!wanted.has(ref.n)) continue
    const entry = store.entry(ref.sessionId, ref.entryId)
    out.push(`### #${ref.n}`, '', `${when(ref.ts)}. Session “${ref.sessionTitle}”, request ${ref.seq}.`, '', '**Request**', '', quote(entry?.prompt.trim() || ref.prompt || '(image only)'), '')
    for (const d of entry?.decisions ?? []) out.push(`- ${d.question} Answer: ${d.answer}`)
    if (entry?.decisions.length) out.push('')
    if (entry?.report) out.push('**Claude’s closing message**', '', quote(entry.report.trim()), '')
    const files = [...new Set(entry?.files.map((f) => `${f.displayPath}${f.evidence === 'inferred' ? ' (inferred)' : ''}`) ?? [])]
    if (files.length) out.push(`**Files changed:** ${files.slice(0, 60).map((f) => `\`${f}\``).join(', ')}${files.length > 60 ? ` and ${files.length - 60} more` : ''}`, '')
  }
  return out.join('\n')
}

function evidence(story: Story): string {
  const a = story.analysis
  const out: string[] = ['## Decisions and who made them', '']
  for (const d of a.decisions) out.push(`- **${d.title}** (${BY[d.by]}, ${SUPPORT[d.support]}, ${BASIS[d.basis]}). ${d.reason ?? 'No reason was recorded.'}${d.alternatives.length ? ` Not chosen: ${d.alternatives.join('; ')}.` : ''}${cite(d.refs)}`)
  if (a.suggestions.length) out.push('', '## What Claude suggested', '', ...a.suggestions.map((s) => `- **${s.title}**: ${s.response}.${s.reason ? ` ${s.reason}` : ''}${cite(s.refs)}`))
  if (a.unknowns.length) out.push('', '## Not in the history', '', ...a.unknowns.map((u) => `- ${u}`))
  if (story.gaps.length) out.push('', '## Missing from the record', '', ...story.gaps.map((g) => `- ${g}`))
  return `${out.join('\n')}\n`
}

export function storyMarkdown(store: Store, story: Story, { doc, sources }: StoryExport): string {
  if (doc !== 'all') {
    const markdown = story.docs.find((d) => d.kind === doc)?.markdown
    if (!markdown) throw new Error('That document has not been written yet.')
    return `${redact(sources ? `${markdown.trim()}\n\n${sourceList(store, story, citedIn(markdown))}` : withoutCitations(markdown)).trimEnd()}\n`
  }
  const docs = (['journey', 'case', 'interview'] as const).flatMap((kind) => story.docs.find((d) => d.kind === kind)?.markdown.trim() ?? [])
  return `${redact([...docs, evidence(story), sourceList(store, story, story.refs.map((r) => r.n))].join('\n\n---\n\n')).trimEnd()}\n`
}

export function storyJson(store: Store, story: Story, projectName: string): string {
  const iso = (ts: number) => new Date(ts).toISOString()
  return `${redact(JSON.stringify({
    format: 'buildlog.story', formatVersion: 1, exportedAt: iso(Date.now()), project: { name: projectName, path: story.projectId },
    writtenAt: iso(story.createdAt), model: story.model, checkedAt: story.checkedAt && iso(story.checkedAt), addedByYou: story.context || null,
    documents: Object.fromEntries(story.docs.map((d) => [d.kind, { markdown: d.markdown, editedByHand: d.editedAt !== null }])),
    analysis: story.analysis, missing: story.gaps, checks: story.checks,
    sources: story.refs.map((ref) => {
      const entry = store.entry(ref.sessionId, ref.entryId)
      return { number: ref.n, sessionId: ref.sessionId, session: ref.sessionTitle, requestInSession: ref.seq, at: iso(ref.ts), request: entry?.prompt ?? ref.prompt, claudeReport: entry?.report ?? null, choices: entry?.decisions ?? [], files: [...new Set(entry?.files.map((f) => f.displayPath) ?? [])] }
    }),
  }, null, 2))}\n`
}

export function storyFileName(projectName: string, { doc, format }: StoryExport): string {
  const slug = projectName.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'project'
  return `${slug}-${doc === 'all' ? 'story' : NAMES[doc]}.${format === 'json' ? 'json' : 'md'}`
}
