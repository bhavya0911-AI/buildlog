import type { Point, PointKind } from '@shared/types'

interface PromptText {
  text: string
  kind: 'prompt' | 'shell' | 'command'
  images: number
  /** Output of a command the user ran with "!". */
  shellOutput: string | null
}

const tag = (text: string, name: string) => new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(text)?.[1]
const unescapeXml = (text: string) =>
  text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')

/** Pull the words the user typed out of a user record, leaving out what Claude Code wrapped around them. */
export function extractPrompt(content: unknown): PromptText | null {
  const blocks: { type?: string; text?: string }[] = typeof content === 'string' ? [{ type: 'text', text: content }] : Array.isArray(content) ? content : []
  const images = blocks.filter((b) => b?.type === 'image').length
  const texts = blocks
    .filter((b) => b?.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text!)
    .map((text) => text.replace(/^\s*<(system-reminder|ide_[a-z_]+|local-command-caveat)>[\s\S]*?<\/\1>\s*/g, ''))
    .filter((text) => text.trim() !== '')
  const joined = texts.join('\n\n')
  if (!joined.trim()) return images ? { text: '', kind: 'prompt', images, shellOutput: null } : null

  if (/^\s*<bash-input>/.test(joined)) {
    const output = [tag(joined, 'bash-stdout'), tag(joined, 'bash-stderr')].filter((s) => s?.trim()).join('\n')
    return { text: unescapeXml(tag(joined, 'bash-input') ?? '').trim(), kind: 'shell', images, shellOutput: unescapeXml(output) || null }
  }
  if (/^\s*<(?:bash-stdout|bash-stderr|local-command-stdout|local-command-stderr|task-notification|teammate-message)>/.test(joined)) return null

  const command = /<command-name>\s*([^<]+?)\s*<\/command-name>/.exec(joined)
  if (command && /^\s*<command-(?:name|message|args)>/.test(joined)) {
    const name = command[1]!.startsWith('/') ? command[1]! : `/${command[1]}`
    const args = (tag(joined, 'command-args') ?? '').trim()
    return { text: args ? `${name} ${unwrapPaste(args)}` : name, kind: 'command', images, shellOutput: null }
  }
  return { text: unwrapPaste(joined), kind: 'prompt', images, shellOutput: null }
}

/** The app wraps pasted text in tags the user never typed. */
function unwrapPaste(text: string): string {
  return text.replace(/<\/?pasted_content(?: id="[^"]*")?>\n?/g, '').replace(/^\n+|\s+$/g, '')
}

export function stripMarkdown(text: string): string {
  return text
    .replace(/```[\s\S]*?(?:```|$)/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/(^|[\s(])[*_]([^*_\n]+)[*_](?=[\s).,;:!?]|$)/g, '$1$2')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/<[^>\n]{1,80}>/g, '')
}

/** Split prose into sentences without breaking on "v2.1", "e.g." or file names. */
export function sentences(text: string): string[] {
  return text
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?…])(?<!\b(?:e\.g|i\.e|etc|vs|approx|no)\.)\s+(?=["'“(]?[A-Z0-9`/])/)
    .map((s) => s.trim())
    .filter(Boolean)
}

const FILLER = /^(?:done|all set|great|perfect|sure|okay|ok|yes|no|got it|good news|here(?:'s| is| are)[^.]*)[.!:—-]*$/i

/** The opening one or two sentences of Claude's closing message. */
export function leadSentences(markdown: string, limit = 260): string {
  const paragraphs = markdown
    .replace(/```[\s\S]*?(?:```|$)/g, '')
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter((p) => p && !/^#{1,6}\s[^\n]*$/.test(p) && !/^\|/.test(p) && !/^(?:---|\*\*\*)$/.test(p))
  let out = ''
  for (const paragraph of paragraphs) {
    const body = paragraph.replace(/^#{1,6}\s.*\n/, '')
    const isList = /^\s*(?:[-*+]|\d+[.)])\s/.test(body)
    // One good sentence says more than a list squeezed into a line.
    if (isList && out.length >= 30 && !out.endsWith(':')) break
    // List items rarely end in a full stop. Without one they would run together.
    const listed = body.replace(/([^\s.!?:;,])[ \t]*(?=\n\s*(?:[-*+]|\d+[.)])\s|$(?![\s\S]))/g, isList ? '$1.' : '$1')
    const plain = stripMarkdown(listed.replace(/^\s*(?:[-*+]|\d+[.)])\s+/gm, '')).trim()
    for (const sentence of sentences(plain)) {
      if (!out && FILLER.test(sentence)) continue
      if (out && out.length + sentence.length > limit) return out
      out = out ? `${out} ${sentence}` : sentence
      if (out.length >= limit * 0.6 && !out.endsWith(':')) return clip(out, limit)
    }
    if (out.length >= 60) break
  }
  // A sentence that introduces a list means nothing without the list.
  const parts = sentences(out)
  if (parts.length > 1 && parts.at(-1)!.endsWith(':')) parts.pop()
  return clip(parts.join(' ').replace(/:$/, '.'), limit)
}

export function clip(text: string, limit: number): string {
  if (text.length <= limit) return text
  const cut = text.slice(0, limit)
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), limit * 0.7)).replace(/[\s,;:.–—-]+$/, '')}…`
}

const two = (n: number) => String(n).padStart(2, '0')
export const clock = (ts: number) => `${two(new Date(ts).getHours())}:${two(new Date(ts).getMinutes())}`
export const stamp = (ts: number) => {
  const d = new Date(ts)
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${clock(ts)}`
}

/** Groups neighbours so that the texts of each group fit in `limit` characters with a blank line between them. */
export function fill<T>(items: T[], limit: number, text: (item: T) => string): T[][] {
  const groups: T[][] = []
  let used = Infinity
  for (const item of items) {
    const size = text(item).length + 2
    if (used + size > limit) {
      groups.push([])
      used = 0
    }
    groups.at(-1)!.push(item)
    used += size
  }
  return groups
}

/** A request's opening words, for a session without a title of its own. */
export const titleFrom = (prompt: string): string => clip(prompt.replace(/\s+/g, ' ').trim(), 80)

const POINT_RULES: [PointKind, RegExp][] = [
  ['fix', /\b(?:fix(?:ed|es)|resolved|corrected|repaired|no longer|(?:did|does|was|were) (?:nothing|not|n[o']t)\b.{3,160}\bnow\b|(?:didn't|doesn't|wasn't|weren't|couldn't)\b.{3,160}\bnow\b|stopped .{3,40} from|the (?:bug|cause|problem) was)\b/i],
  ['decision', /\b(?:chose|decided|opted|went with|instead of|rather than|deliberately|trade-?off|on purpose|left .{3,50} (?:alone|unchanged|as is))\b/i],
  ['feature', /\b(?:added|adds|built|created|implemented|introduced|set up|wired|now (?:supports?|shows?|lets?|has|have|works?|includes?)|you can now|new)\b/i],
  ['improvement', /\b(?:improved|updated|changed|refined|moved|renamed|simplified|reduced|increased|replaced|refactored|tightened|polished|adjusted|switched|removed|cleaned|redesigned|now|uses|matches)\b/i],
]

/** Statements from Claude's closing message, sorted by what they describe. Nothing is reworded. */
export function extractPoints(markdown: string): Point[] {
  const points: Point[] = []
  const seen = new Set<string>()
  const body = markdown.replace(/```[\s\S]*?(?:```|$)/g, '')
  const lines = body.split('\n')
  const items = lines.filter((l) => /^\s*(?:[-*+]|\d+[.)])\s+/.test(l))
  const source = items.length >= 2 ? items : sentences(lines.filter((l) => !/^\s*(?:#|\|)/.test(l)).join(' '))
  for (const raw of source) {
    const text = stripMarkdown(raw.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '')).replace(/\s+/g, ' ').trim()
    if (text.length < 16 || text.endsWith('?') || text.endsWith(':')) continue
    // "src/app.ts: what it does" describes a file, and is shown next to that file instead.
    if (/^\.?[\w@/-][\w@./-]*(?:\/|\.\w{1,5})(?:\s\([^)]*\))?\s*(?::|–|—|-\s)/.test(text)) continue
    if (/^(?:you(?:'ll| will| should| need| can(?! now))|if you|want me|let me|i(?:'ll| will| can| could)|next\b|run\b|open\b|try\b|click\b|go to\b|to (?:run|see|use|start)\b)/i.test(text)) continue
    const key = text.toLowerCase()
    if (seen.has(key)) continue
    const rule = POINT_RULES.find(([, pattern]) => pattern.test(text))
    if (!rule) continue
    seen.add(key)
    points.push({ kind: rule[0], text: clip(text, 260) })
    if (points.length >= 14) break
  }
  return points
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** What Claude said about a file, when a list item or table row is about that file in particular. */
export function noteFromText(texts: string[], basename: string): string | null {
  const name = new RegExp(`(?<![\\w-])${escapeRegExp(basename)}(?![\\w-])`)
  const tidy = (text: string) => clip(text.charAt(0).toUpperCase() + text.slice(1), 180)
  for (let i = texts.length - 1; i >= 0; i--) {
    for (const line of texts[i]!.split('\n')) {
      if (!name.test(line)) continue
      if (/^\s*\|/.test(line)) {
        const cells = line.replace(/^\s*\||\|\s*$/g, '').split('|').map((c) => stripMarkdown(c).trim())
        const rest = cells.slice(1).filter((c) => c.length >= 8).at(-1)
        if (name.test(cells[0]!) && rest) return tidy(rest)
        continue
      }
      if (!/^\s*(?:[-*+]|\d+[.)])\s/.test(line)) continue
      const plain = stripMarkdown(line).replace(/^\s*(?:[-*+]|\d+[.)])\s*/, '').trim()
      const at = plain.search(name)
      if (at === -1) continue
      const after = /^\s*(?:\([^)]*\))?\s*(?::|–|—|-(?=\s))\s*(.+)$/.exec(plain.slice(at + basename.length))?.[1]
      if (after && after.length >= 12 && !/\s/.test(plain.slice(0, at))) return tidy(after)
      const sentence = sentences(plain).find((s) => name.test(s))
      // A sentence that lists several files says little about any one of them.
      const others = sentence?.match(/[\w-]+\.(?:[jt]sx?|css|html|json|md|py|swift|rs|go|txt|ya?ml)\b/g)?.filter((f) => f !== basename).length ?? 0
      if (sentence && sentence.length >= 20 && !others) return tidy(sentence)
    }
  }
  return null
}

const DECLARATION =
  /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:abstract\s+)?(?:function\*?|class|interface|type|enum|const|let|def|fn|func|struct|impl|trait|module)\s+([A-Za-z_$][\w$]{2,})/
const HEADING = /^#{1,4}\s+(.{3,60})$/
const SELECTOR = /^\s*([.#][A-Za-z][\w-]+)[^{;]*\{\s*$/

/** Describe a patch by the declarations, headings or selectors it adds and removes. */
export function noteFromPatch(patch: string, path: string): string | null {
  const added = new Set<string>()
  const removed = new Set<string>()
  const markdown = /\.mdx?$/i.test(path)
  const css = /\.(?:css|scss|less)$/i.test(path)
  for (const line of patch.split('\n')) {
    const sign = line[0]
    if (sign !== '+' && sign !== '-') continue
    const body = line.slice(1)
    const top = /^\s{0,2}\S/.test(body)
    const name = markdown ? HEADING.exec(body)?.[1] : css ? SELECTOR.exec(body)?.[1] : top ? DECLARATION.exec(body)?.[1] : undefined
    if (name) (sign === '+' ? added : removed).add(name.trim())
  }
  const gained = [...added].filter((n) => !removed.has(n))
  const lost = [...removed].filter((n) => !added.has(n))
  const touched = [...added].filter((n) => removed.has(n))
  const list = (names: string[]) => (names.length > 3 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more` : names.join(names.length === 2 ? ' and ' : ', '))
  const parts = [gained.length && `Adds ${list(gained)}`, touched.length && `${gained.length ? 'updates' : 'Updates'} ${list(touched)}`, lost.length && `${gained.length || touched.length ? 'removes' : 'Removes'} ${list(lost)}`].filter(Boolean)
  return parts.length ? parts.join('; ') : null
}
