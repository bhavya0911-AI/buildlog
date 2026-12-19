/** A document is edited and rewritten one section at a time. A section starts at a "## " heading. */
export interface Section {
  /** Null for the title and introduction above the first heading. */
  heading: string | null
  text: string
}

export function splitSections(markdown: string): Section[] {
  const sections: Section[] = []
  let lines: string[] = []
  let heading: string | null = null
  let fence: string | null = null
  const close = () => {
    const text = lines.join('\n').trim()
    if (text) sections.push({ heading, text })
  }
  for (const line of markdown.replace(/\r\n/g, '\n').split('\n')) {
    const mark = /^\s*(```+|~~~+)/.exec(line)?.[1]
    if (mark) fence = fence === null ? mark[0]! : fence === mark[0] ? null : fence
    const title = fence === null ? /^##\s+(.+?)\s*#*$/.exec(line)?.[1] : undefined
    if (title) {
      close()
      lines = []
      heading = title
    }
    lines.push(line)
  }
  close()
  return sections
}

export const joinSections = (sections: string[]): string => `${sections.map((s) => s.trim()).filter(Boolean).join('\n\n')}\n`

/** "[#3]", "[#3, #7]" and "[#3 to #5]". The last one covers everything in between. */
const CITATION = /\[(#\d+(?:\s*(?:,|and|to|–|-)\s*#?\d+)*)\](?!\()/g

export function citedIn(markdown: string): number[] {
  const found = new Set<number>()
  for (const [, list] of markdown.matchAll(CITATION)) {
    for (const [, from, to] of list!.matchAll(/(\d+)\s*(?:to|–|-)\s*#?(\d+)/g)) for (let n = Number(from); n <= Math.min(Number(to), Number(from) + 500); n++) found.add(n)
    for (const [n] of list!.matchAll(/\d+/g)) found.add(Number(n))
  }
  return [...found].sort((a, b) => a - b)
}

export const withoutCitations = (markdown: string): string => markdown.replace(/[ \t]*\[#\d+(?:\s*(?:,|and|to|–|-)\s*#?\d+)*\](?!\()/g, '')

/** "#1, #4 to #9". Three or more in a row become a range, so a long stretch of work stays readable. */
export function citationList(numbers: number[]): string {
  const runs: [number, number][] = []
  for (const n of numbers) {
    const last = runs.at(-1)
    if (last && n === last[1] + 1) last[1] = n
    else runs.push([n, n])
  }
  return runs.map(([from, to]) => (from === to ? `#${from}` : to === from + 1 ? `#${from}, #${to}` : `#${from} to #${to}`)).join(', ')
}

/** Keeps only references that exist, so a made-up number can never look like a source. */
export function keepKnownCitations(markdown: string, known: ReadonlySet<number>): string {
  return markdown.replace(/([ \t]*)\[(#\d+(?:\s*(?:,|and|to|–|-)\s*#?\d+)*)\](?!\()/g, (_m, space: string, list: string) => {
    const numbers = citedIn(`[${list}]`).filter((n) => known.has(n))
    if (!numbers.length) return ''
    return `${space}[${citationList(numbers)}]`
  })
}

export const countWords = (markdown: string): number => (withoutCitations(markdown).replace(/[#*_>`|-]+/g, ' ').match(/[\p{L}\p{N}][\p{L}\p{N}'’.,-]*/gu) ?? []).length
