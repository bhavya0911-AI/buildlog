import { randomUUID } from 'node:crypto'
import { citedIn, keepKnownCitations, splitSections, withoutCitations } from '@shared/sections'
import type { StoryCheck, StoryDocKind } from '@shared/types'
import { plainText } from './analyse'

type Json = Record<string, any>

/** When neighbouring sentences point at the same request, one reference after the last of them is enough. */
export const mergeCitations = (markdown: string): string => {
  let text = markdown
  for (let before = ''; before !== text; ) {
    before = text
    text = text.replace(/[ \t]*\[((?:#\d+(?:, | to )?)+)\]([^\n[\]]*)(?=\[\1\])/g, (_m, _list: string, between: string) => between)
  }
  return text
}

/** Removes a fence around the whole reply, and any reference to a request that does not exist. */
export function tidyDocument(text: string, known: ReadonlySet<number>): string {
  const body = text.trim().replace(/^```(?:markdown|md)?\n([\s\S]*?)\n```$/, '$1').replace(/^(?!#)[^\n]*\n+(?=# )/, '')
  return `${mergeCitations(keepKnownCitations(body, known)).replace(/^\s*(?:---|\*\*\*)\s*$/gm, '').replace(/\n{3,}/g, '\n\n').trim()}\n`
}

/** Every quotation in a text that is not in the history word for word. `corpus` is already plain text. */
export function unknownQuotes(markdown: string, corpus: string): string[] {
  const prose = withoutCitations(markdown).replace(/```[\s\S]*?```/g, '')
  const quotes = [...prose.matchAll(/“([^“”\n]{12,400})”|"([^"\n]{12,400})"/g)].map((m) => (m[1] ?? m[2])!)
  return [...new Set(quotes)].filter((q) => plainText(q).split(' ').length >= 4 && !q.split(/…|\.\.\./).every((piece) => corpus.includes(plainText(piece))))
}

const HANDS_ON = /\bI(?:['’]d| had| have| then| also| just| first| later| finally| quickly| eventually| simply)* (?:built|rebuilt|coded|programmed|implemented|developed|wrote|rewrote|created|added|fixed|patched|refactored|installed|deployed|redeployed|provisioned|configured|set up|shipped|launched|migrated|stored|moved|removed|replaced|reproduced|redesigned)\b/

/** Sentences in which the person seems to have done the work by hand. Claude usually did, so these get a second look. */
export const claimedWork = (markdown: string): string[] =>
  markdown.split('\n').filter((line) => !line.startsWith('#')).flatMap((line) => line.match(/[^.!?]+(?:[.!?]+["”']?(?:\s*\[#[^\]]+\])?|$)/g) ?? []).map((s) => s.trim().replace(/^[-*]\s+/, '')).filter((s) => HANDS_ON.test(s))

export interface DocSection {
  doc: StoryDocKind
  index: number
  text: string
  refs: number[]
}

export const sectionsOf = (doc: StoryDocKind, markdown: string): DocSection[] => splitSections(markdown).map((s, index) => ({ doc, index, text: s.text, refs: citedIn(s.text) }))

/** Groups sections so that each group and its sources fit in one reading. */
export function groupSections(sections: DocSection[], sizeOf: (n: number) => number, limit: number): DocSection[][] {
  const groups: DocSection[][] = []
  let group: DocSection[] = []
  let refs = new Set<number>()
  const weigh = (set: ReadonlySet<number>) => [...set].reduce((sum, n) => sum + sizeOf(n), 0)
  for (const section of sections) {
    const next = new Set([...refs, ...section.refs])
    if (group.length && weigh(next) > limit) {
      groups.push(group)
      group = []
      refs = new Set(section.refs)
    } else refs = next
    group.push(section)
  }
  if (group.length) groups.push(group)
  return groups
}

/** A correction sometimes starts with the sentence before it ("We built it. We built it in May."). Then that sentence goes. */
function dropStartOf(section: string, text: string, fix: string): string {
  const at = section.indexOf(text)
  const before = /(?:^|[.!?]["”’)]?(?:\s*\[[^\]]*\])?[ \t]+|\n)([^\n.!?]+[.!?]["”’)]?(?:\s*\[[^\]]*\])?[ \t]+)$/.exec(section.slice(0, at))?.[1]
  if (!before || /^\s*(#|[-*] )/.test(before)) return section
  const said = plainText(withoutCitations(before))
  if (said.split(' ').length < 4 || !`${plainText(withoutCitations(fix))} `.startsWith(`${said} `)) return section
  return section.slice(0, at - before.length) + section.slice(at)
}

/**
 * Applies the corrections that can be placed with certainty: the words must appear exactly once.
 * Everything else is left as it is and shown to the person.
 */
export function applyIssues(sections: DocSection[], reply: Json, known: ReadonlySet<number>): { sections: DocSection[]; checks: StoryCheck[] } {
  const next = sections.map((s) => ({ ...s }))
  const checks: StoryCheck[] = []
  for (const issue of Array.isArray(reply.issues) ? reply.issues : []) {
    const text = typeof issue?.text === 'string' ? issue.text.trim().replace(/^[-*]\s+/, '') : ''
    const problem = typeof issue?.problem === 'string' ? issue.problem.trim() : ''
    if (!text || !problem) continue
    const named = next[Number(issue.section) - 1]
    const target = named?.text.includes(text) ? named : next.find((s) => s.text.includes(text))
    if (!target) continue
    const fix = typeof issue.fix === 'string' ? keepKnownCitations(issue.fix.trim().replace(/^[-*]\s+/, ''), known).trim() : null
    const once = target.text.split(text).length === 2
    // A heading holds the section together, and an empty one would be worse than a doubtful sentence.
    if (fix === null || !once || /^#/.test(text) || /\n\s*\n/.test(fix)) {
      checks.push({ id: randomUUID(), doc: target.doc, status: 'open', text, problem })
      continue
    }
    if (fix === text) continue
    // A correction that only repeats what the section already says is a removal.
    const rest = target.text.replace(text, '')
    const repeats = fix !== '' && plainText(withoutCitations(rest)).includes(plainText(withoutCitations(fix)))
    if (!repeats && fix) target.text = dropStartOf(target.text, text, fix)
    target.text = mergeCitations(target.text.replace(text, () => (repeats ? '' : fix))).replace(/(\S) {2,}(?=\S)/g, '$1 ').replace(/^[-*][ \t]*$\n?/gm, '').replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim()
    checks.push({ id: randomUUID(), doc: target.doc, status: 'fixed', text, problem })
  }
  return { sections: next, checks }
}
