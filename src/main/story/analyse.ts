import { EVENT_KINDS, type Actor, type Basis, type EventKind, type StoryAnalysis, type StoryEvent, type StoryNote } from '@shared/types'
import type { StoryRequest } from './collect'
import { stamp } from '../transcript/text'

type Json = Record<string, any>

/** Finds the JSON object in a reply, even with a fence or a stray sentence around it. */
export function parseReply(text: string): Json {
  const from = text.indexOf('{')
  const to = text.lastIndexOf('}')
  if (from === -1 || to <= from) throw new Error('There was no JSON in the reply.')
  const value = JSON.parse(text.slice(from, to + 1))
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('The reply was not a JSON object.')
  return value
}

const list = (value: unknown): Json[] => (Array.isArray(value) ? value.filter((v) => v && typeof v === 'object') : [])
const words = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.map(words).filter(Boolean) : [])
const numbers = (value: unknown, known: ReadonlySet<number>): number[] => (Array.isArray(value) ? [...new Set(value.map((v) => Number(String(v).replace(/^#/, ''))).filter((n) => known.has(n)))].sort((a, b) => a - b) : [])
const actor = (value: unknown): Actor => (/^(?:you|user|the person|person|me)$/i.test(words(value)) ? 'you' : /^(?:both|together)$/i.test(words(value)) ? 'both' : 'claude')
/** Anything unlabelled is treated as a reading, which is the weakest claim. */
const basis = (value: unknown): Basis => (value === 'said' || value === 'shown' ? value : 'interpreted')

/** Same words, whatever the quote marks, case, spacing or punctuation around them. */
export const plainText = (text: string) => text.toLowerCase().replace(/[‘’]/g, "'").replace(/[^\p{L}\p{N}']+/gu, ' ').trim()

export interface Reading {
  events: Omit<StoryEvent, 'id' | 'ts'>[]
  covered: number[]
}

export function readEvents(reply: Json, refs: number[], requests: ReadonlyMap<number, StoryRequest>): Reading {
  const known = new Set(refs)
  const events = list(reply.events).flatMap((e): Reading['events'] => {
    const cited = numbers(e.refs, known)
    const title = words(e.title)
    if (!cited.length || !title) return []
    const quote = words(e.quote).replace(/^["“”']+|["“”']+$/g, '')
    return [{
      title, detail: words(e.detail), kind: EVENT_KINDS.includes(e.kind) ? (e.kind as EventKind) : 'request', by: actor(e.by), basis: basis(e.basis), topic: words(e.topic) || 'General', refs: cited,
      quote: quote && cited.some((n) => isSaid(quote, requests.get(n))) ? quote : null,
    }]
  })
  return { events, covered: [...new Set([...events.flatMap((e) => e.refs), ...numbers(reply.routine, known)])] }
}

const personWords = (request: StoryRequest): string => [...request.text.matchAll(/<(person|choices_the_person_made)>\n([\s\S]*?)\n<\/\1>/g)].map((m) => m[2]).join('\n')
const isSaid = (quote: string, request: StoryRequest | undefined): boolean => !!request && plainText(personWords(request)).includes(plainText(quote))

/** Numbers events by when they happened, whatever part of the history they were found in. */
export function orderEvents(events: Reading['events'], requests: ReadonlyMap<number, StoryRequest>): StoryEvent[] {
  return events
    .map((event) => ({ ...event, ts: requests.get(event.refs[0]!)!.ref.ts }))
    .sort((a, b) => a.refs[0]! - b.refs[0]!)
    .map((event, index) => ({ ...event, id: `E${index + 1}` }))
}

export const eventLine = (e: StoryEvent): string =>
  `${e.id} [${e.refs.map((n) => `#${n}`).join(', ')}] ${stamp(e.ts)} | topic: ${e.topic} | ${e.kind} | by: ${e.by} | basis: ${e.basis}\n${e.title}. ${e.detail}${e.quote ? `\nquote: "${e.quote}"` : ''}`

export function readConnections(reply: Json, events: StoryEvent[], known: ReadonlySet<number>): Omit<StoryAnalysis, 'events'> {
  const ids = new Map(events.map((e, index) => [e.id, index]))
  const taken = new Set<string>()
  const eventIds = (value: unknown) => strings(value).filter((id) => ids.has(id))
  const milestones = list(reply.milestones).flatMap((m) => {
    const mine = eventIds(m.events).filter((id) => !taken.has(id))
    for (const id of mine) taken.add(id)
    return mine.length && words(m.title) ? [{ title: words(m.title), summary: words(m.summary), events: mine }] : []
  })
  if (!milestones.length) throw new Error('No milestones were returned.')
  const first = (m: { events: string[] }) => Math.min(...m.events.map((id) => ids.get(id)!))
  milestones.sort((a, b) => first(a) - first(b))
  // An event Claude forgot to place still belongs to the stage it happened in.
  for (const event of events) {
    if (taken.has(event.id)) continue
    const at = ids.get(event.id)!
    const home = milestones.filter((m) => first(m) <= at).at(-1) ?? milestones[0]!
    home.events.push(event.id)
  }
  for (const m of milestones) m.events.sort((a, b) => ids.get(a)! - ids.get(b)!)

  const notes = (value: unknown): StoryNote[] => list(value).flatMap((n) => (words(n.text) ? [{ text: words(n.text), basis: basis(n.basis), refs: numbers(n.refs, known) }] : []))
  return {
    milestones,
    arcs: list(reply.arcs).flatMap((a) => {
      const mine = eventIds(a.events).sort((x, y) => ids.get(x)! - ids.get(y)!)
      return mine.length > 1 && words(a.title) ? [{ title: words(a.title), story: words(a.story), events: mine }] : []
    }),
    decisions: list(reply.decisions).flatMap((d) => {
      const refs = numbers(d.refs, known)
      if (!words(d.title) || !refs.length) return []
      return [{ title: words(d.title), by: actor(d.by), reason: words(d.reason) || null, alternatives: strings(d.alternatives), support: d.support === 'tested' || d.support === 'judgement' ? d.support : ('unclear' as const), basis: basis(d.basis), refs }]
    }),
    suggestions: list(reply.suggestions).flatMap((s) => {
      const refs = numbers(s.refs, known)
      if (!words(s.title) || !refs.length) return []
      return [{ title: words(s.title), response: ['accepted', 'changed', 'rejected'].includes(s.response) ? s.response : ('unanswered' as const), reason: words(s.reason) || null, refs }]
    }),
    struggles: notes(reply.struggles),
    lessons: notes(reply.lessons),
    unknowns: strings(reply.unknowns).slice(0, 12),
  }
}

const cite = (refs: number[]) => (refs.length ? ` [${refs.map((n) => `#${n}`).join(', ')}]` : '')

/** The whole analysis as text, for the steps that write and check. */
export function analysisText(a: StoryAnalysis): string {
  const byId = new Map(a.events.map((e) => [e.id, e]))
  const out: string[] = []
  for (const [index, m] of a.milestones.entries()) out.push(`<milestone number="${index + 1}" title="${m.title.replace(/"/g, "'")}">`, m.summary, '', m.events.map((id) => eventLine(byId.get(id)!)).join('\n\n'), '</milestone>', '')
  const section = (tag: string, lines: string[]) => lines.length && out.push(`<${tag}>`, ...lines.map((l) => `- ${l}`), `</${tag}>`, '')
  section('how_features_changed', a.arcs.map((arc) => `${arc.title}: ${arc.story}${cite([...new Set(arc.events.flatMap((id) => byId.get(id)?.refs ?? []))].sort((x, y) => x - y))}`))
  section('decisions', a.decisions.map((d) => `${d.title} | by: ${d.by} | basis: ${d.basis} | support: ${d.support} | reason: ${d.reason ?? 'not recorded'}${d.alternatives.length ? ` | not chosen: ${d.alternatives.join('; ')}` : ''}${cite(d.refs)}`))
  section('claudes_suggestions', a.suggestions.map((s) => `${s.title} | ${s.response}${s.reason ? `: ${s.reason}` : ''}${cite(s.refs)}`))
  section('struggles', a.struggles.map((s) => `${s.text} | basis: ${s.basis}${cite(s.refs)}`))
  section('lessons', a.lessons.map((s) => `${s.text} | basis: ${s.basis}${s.basis === 'interpreted' ? ' (the person never said this)' : ''}${cite(s.refs)}`))
  section('not_in_the_history', a.unknowns)
  return out.join('\n').trim()
}

/** Very long projects are connected in batches. Their results are joined here, in order. */
export function joinAnalyses(parts: Omit<StoryAnalysis, 'events'>[], events: StoryEvent[]): StoryAnalysis {
  const unknowns = [...new Map(parts.flatMap((p) => p.unknowns).map((u) => [plainText(u), u])).values()].slice(0, 12)
  return {
    milestones: parts.flatMap((p) => p.milestones), arcs: parts.flatMap((p) => p.arcs), decisions: parts.flatMap((p) => p.decisions), suggestions: parts.flatMap((p) => p.suggestions),
    struggles: parts.flatMap((p) => p.struggles), lessons: parts.flatMap((p) => p.lessons), unknowns, events,
  }
}
