import type { SearchField, SessionMatch } from './types'

/** Matches in a snippet are wrapped in these, so transcript text is never treated as markup. */
export const MARK_START = '\u0001'
export const MARK_END = '\u0002'

/** How strongly each place counts, best first. A session's own name comes before all of them. */
export const FIELD_RANK: Record<SearchField, number> = { request: 1, summary: 2, reply: 3, file: 4, command: 4 }
export const TITLE_RANK = 0
/** Every word is in the session's name and project name together, but not in the name alone. */
export const TITLE_AND_PROJECT_RANK = 0.5

export const FIELD_LABEL: Record<SearchField, string> = {
  request: 'You asked',
  summary: 'Claude did',
  reply: 'Claude said',
  file: 'File',
  command: 'Command',
}

const WORD = /[\p{L}\p{N}_]+/gu

/** The words of a search, each one at least the start of a word in what it finds. */
export function searchTerms(query: string): string[] {
  return [...new Set((query.toLowerCase().match(WORD) ?? []).filter(Boolean))]
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

function pattern(terms: string[]): RegExp | null {
  if (!terms.length) return null
  // Longest first, so "sidebar" wins over "side" when both are typed.
  const alternatives = [...terms].sort((a, b) => b.length - a.length).map(escape).join('|')
  return new RegExp(`(?<![\\p{L}\\p{N}_])(?:${alternatives})[\\p{L}\\p{N}_]*`, 'giu')
}

/** True when every term starts some word of the text. */
export function hasAllTerms(text: string, terms: string[]): boolean {
  if (!terms.length) return false
  const words = text.toLowerCase().match(WORD) ?? []
  return terms.every((term) => words.some((word) => word.startsWith(term)))
}

/** Wraps every word that starts with a term, the way search snippets come back. */
export function markTerms(text: string, terms: string[]): string {
  const re = pattern(terms)
  return re ? text.replace(re, (word) => `${MARK_START}${word}${MARK_END}`) : text
}

export function isMarked(text: string): boolean {
  return text.includes(MARK_START)
}

interface Named {
  id: string
  title: string
  projectName: string
  updatedAt: number
}

export interface RankedSession<S extends Named> {
  session: S
  /** Lower is better: the session's name, then your request, Claude's summary, its reply, then files and commands. */
  rank: number
  /** Null when only the name matched. */
  match: SessionMatch | null
}

/**
 * The order of the search across every session. A better place to match always wins; between two sessions that matched in
 * the same kind of place, the one used more recently comes first. Sessions the list no longer has are left out.
 */
export function rankSessions<S extends Named>(sessions: S[], matches: SessionMatch[], terms: string[], limit = 25): RankedSession<S>[] {
  if (!terms.length) return []
  const byId = new Map(matches.map((m) => [m.sessionId, m]))
  const ranked: RankedSession<S>[] = []
  for (const session of sessions) {
    const match = byId.get(session.id) ?? null
    const named = hasAllTerms(session.title, terms) ? TITLE_RANK : hasAllTerms(`${session.title} ${session.projectName}`, terms) ? TITLE_AND_PROJECT_RANK : Infinity
    const rank = Math.min(named, match ? FIELD_RANK[match.best] : Infinity)
    if (rank !== Infinity) ranked.push({ session, rank, match })
  }
  return ranked.sort((a, b) => a.rank - b.rank || b.session.updatedAt - a.session.updatedAt).slice(0, limit)
}
