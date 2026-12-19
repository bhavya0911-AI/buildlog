import type { EntrySummary, SessionSummary } from '@shared/types'
import type { Store } from '../db'
import { redactWithCount } from '@shared/redact'
import { clip } from '../transcript/text'

/** Roughly 100,000 tokens: well inside every current model's window, with room for the answer. */
export const PART_LIMIT = 380_000

interface Detail {
  prompt: number
  narrative: number
  patch: number
  commands: number
}
const FULL: Detail = { prompt: 24_000, narrative: 16_000, patch: 1_600, commands: 60 }
const LEAN: Detail = { prompt: 8_000, narrative: 5_000, patch: 0, commands: 25 }

const stamp = (ts: number) => {
  const d = new Date(ts)
  const two = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`
}
const middle = (text: string, limit: number) => (text.length <= limit ? text : `${text.slice(0, limit * 0.4)}\n[… ${text.length - limit} characters left out …]\n${text.slice(-limit * 0.6)}`)

function describe(store: Store, session: string, entry: EntrySummary, detail: Detail): string {
  const full = store.entry(session, entry.id)
  if (!full) return ''
  const out = [`<request number="${entry.seq}" time="${stamp(entry.ts)}" status="${entry.status}"${entry.rewound ? ' rewound="true"' : ''}>`, '<prompt>', middle(full.prompt, detail.prompt) || '(image only)', '</prompt>']
  const narrative = store.narrative(session, entry.id)
  if (narrative) out.push('<claude_messages>', middle(narrative, detail.narrative), '</claude_messages>')
  if (full.decisions.length) out.push('<answers_from_user>', ...full.decisions.map((d) => `- ${d.question} -> ${d.answer}`), '</answers_from_user>')
  if (full.files.length) {
    out.push('<file_changes>')
    for (const file of full.files) {
      const counts = file.additions === null ? '' : ` (+${file.additions} -${file.deletions ?? 0})`
      out.push(`- ${file.kind} ${file.displayPath}${counts} [${file.evidence === 'inferred' ? 'inferred from a shell command' : 'verified'}]${file.note ? ` ${file.note}` : ''}`)
      if (detail.patch && file.patch) out.push(middle(file.patch, detail.patch))
    }
    out.push('</file_changes>')
  }
  const commands = full.activities.filter((a) => !a.routine)
  if (commands.length) {
    out.push('<commands>')
    for (const a of commands.slice(0, detail.commands)) out.push(`- [${a.outcome}${a.resolvedBy ? ', later succeeded' : ''}] ${clip(a.title.replace(/\s+/g, ' '), 220)}${a.result ? ` => ${a.result}` : ''}`)
    if (commands.length > detail.commands) out.push(`- (${commands.length - detail.commands} more commands not shown)`)
    out.push('</commands>')
  }
  out.push('</request>')
  return out.join('\n')
}

export interface Digest {
  parts: string[]
  characters: number
  redactions: number
}

function header(session: SessionSummary, entries: EntrySummary[]): string {
  return `Project: ${session.projectName}\nSession: ${session.title}\nStarted: ${stamp(session.startedAt)}\nLast activity: ${stamp(session.updatedAt)}\nRequests: ${entries.filter((e) => e.kind !== 'shell').length}`
}

/** The session as text. Long sessions are split into parts that are read one after another. */
export function buildDigest(store: Store, session: SessionSummary, limit = PART_LIMIT): Digest {
  const entries = store.entries(session.id)
  const render = (detail: Detail) => entries.map((e) => describe(store, session.id, e, detail))
  let blocks = render(FULL)
  const size = (list: string[]) => list.reduce((n, b) => n + b.length, 0)
  if (size(blocks) > limit) blocks = render(LEAN)

  const parts: string[] = []
  let part = ''
  for (const block of blocks) {
    if (part && part.length + block.length > limit) {
      parts.push(part)
      part = ''
    }
    part += `${block}\n\n`
  }
  if (part) parts.push(part)

  let redactions = 0
  const safe = parts.map((text) => {
    // Already redacted on import. Checked again because this text leaves the app.
    const result = redactWithCount(`${header(session, entries)}\n\n${text}`)
    redactions += result.count + (text.match(/\[redacted/g)?.length ?? 0)
    return result.text
  })
  return { parts: safe, characters: size(safe), redactions }
}

/** For questions about very long sessions: an outline of everything, plus the requests that match best. */
export function buildFocusedDigest(store: Store, session: SessionSummary, question: string, limit = PART_LIMIT): string {
  const whole = buildDigest(store, session, limit)
  if (whole.parts.length === 1) return whole.parts[0]!
  const entries = store.entries(session.id)
  const score = new Map<string, number>()
  for (const word of question.match(/[\p{L}\p{N}_]{3,}/gu) ?? []) for (const { entryId: id } of store.searchSession(session.id, word)) score.set(id, (score.get(id) ?? 0) + 1)
  const outline = entries.map((e) => `#${e.seq} ${stamp(e.ts)} ${clip(e.prompt.replace(/\s+/g, ' '), 160)} => ${clip(e.summary, 200)}`).join('\n')
  let room = limit - outline.length
  const chosen: EntrySummary[] = []
  for (const entry of [...entries].sort((a, b) => (score.get(b.id) ?? 0) - (score.get(a.id) ?? 0) || b.seq - a.seq)) {
    const size = describe(store, session.id, entry, LEAN).length
    if (size > room) continue
    room -= size
    chosen.push(entry)
  }
  const detail = chosen.sort((a, b) => a.seq - b.seq).map((e) => describe(store, session.id, e, LEAN)).join('\n\n')
  return redactWithCount(`${header(session, entries)}\n\n<outline>\n${outline}\n</outline>\n\nThe requests most relevant to the question, in full:\n\n${detail}`).text
}
