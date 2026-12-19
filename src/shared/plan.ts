/** A piece of a plan, in the shape the editor saves it. */
export interface PlanNode {
  type: string
  attrs?: Record<string, unknown>
  content?: PlanNode[]
  text?: string
  marks?: { type: string; attrs?: Record<string, unknown> }[]
}

/** A finished item. It keeps its details, and the heading it sat under so it can go back there. */
export interface DoneItem {
  id: string
  at: number
  under: string | null
  item: PlanNode
}

export interface PlanDoc extends PlanNode {
  type: 'doc'
  attrs?: { done?: DoneItem[] }
}

/** Something that can be picked to copy: an item at any depth, or a stretch of plain writing. */
export interface PlanPick {
  /** Its position at every level: "0.1" is the second item of the first block, "0.1.2.0" the first item of a list inside it. */
  id: string
  kind: 'item' | 'note'
  /** 0 for an item directly on the page. */
  depth: number
  heading: string | null
  title: string
}

const LISTS = ['taskList', 'bulletList', 'orderedList']

export function plainText(node: PlanNode): string {
  if (node.type === 'hardBreak') return ' '
  return node.text ?? (node.content ?? []).map(plainText).join(node.content?.some((n) => n.content) ? ' ' : '')
}

function inline(nodes: PlanNode[] = []): string {
  return nodes.map((node) => {
    if (node.type === 'hardBreak') return '\n'
    let text = node.text ?? ''
    if (!text.trim()) return text
    const marks = new Map((node.marks ?? []).map((m) => [m.type, m.attrs]))
    if (marks.has('code')) text = `\`${text}\``
    if (marks.has('bold')) text = `**${text}**`
    if (marks.has('italic')) text = `*${text}*`
    if (marks.has('strike')) text = `~~${text}~~`
    const href = marks.get('link')?.href
    return typeof href === 'string' && href !== node.text ? `[${text}](${href})` : text
  }).join('')
}

const indent = (text: string, by: string) => text.replace(/\n(?=[^\n])/g, `\n${by}`)

export function blockMarkdown(node: PlanNode): string {
  switch (node.type) {
    case 'paragraph': return inline(node.content)
    case 'heading': return `## ${inline(node.content)}`
    case 'codeBlock': return `\`\`\`${node.attrs?.language ?? ''}\n${plainText(node)}\n\`\`\``
    case 'blockquote': return `> ${indent((node.content ?? []).map(blockMarkdown).join('\n\n'), '> ')}`
    case 'horizontalRule': return '---'
    case 'taskList': return (node.content ?? []).map((item) => `- [${item.attrs?.checked ? 'x' : ' '}] ${indent(itemMarkdown(item), '  ')}`).join('\n')
    case 'bulletList': return (node.content ?? []).map((item) => `- ${indent(itemMarkdown(item), '  ')}`).join('\n')
    case 'orderedList': return (node.content ?? []).map((item, i) => `${Number(node.attrs?.start ?? 1) + i}. ${indent(itemMarkdown(item), '   ')}`).join('\n')
    default: return inline(node.content)
  }
}

const filled = (nodes: PlanNode[] = []) => nodes.filter((n) => n.type === 'horizontalRule' || plainText(n).trim())
/** An item's own line, then its details directly below. */
export const itemMarkdown = (item: PlanNode) => filled(item.content).map(blockMarkdown).join('\n')
export const itemTitle = (item: PlanNode) => plainText(filled(item.content)[0] ?? { type: 'paragraph' }).replace(/\s+/g, ' ').trim()
export const itemDetails = (item: PlanNode) => filled(item.content).slice(1).map(blockMarkdown).join('\n\n')

/** The items of a list that are still to do, with the path to each. */
const openItems = (list: PlanNode, path: string) =>
  (list.content ?? []).map((item, i) => ({ item, id: `${path}.${i}` })).filter(({ item }) => !item.attrs?.checked && itemTitle(item))
const listsIn = (item: PlanNode, path: string) => (item.content ?? []).map((node, i) => ({ node, path: `${path}.${i}` })).filter(({ node }) => LISTS.includes(node.type))

/** Everything still to do, in page order. Items come before the ones inside them. */
export function planPicks(doc: PlanNode): PlanPick[] {
  const picks: PlanPick[] = []
  let heading: string | null = null
  const addList = (list: PlanNode, path: string, depth: number) => {
    for (const { item, id } of openItems(list, path)) {
      picks.push({ id, kind: 'item', depth, heading, title: itemTitle(item) })
      for (const { node, path: inner } of listsIn(item, id)) addList(node, inner, depth + 1)
    }
  }
  ;(doc.content ?? []).forEach((block, b) => {
    if (block.type === 'heading') heading = plainText(block).trim() || null
    else if (LISTS.includes(block.type)) addList(block, `${b}`, 0)
    else if (plainText(block).trim()) picks.push({ id: `${b}`, kind: 'note', depth: 0, heading, title: plainText(block).replace(/\s+/g, ' ').trim() })
  })
  return picks
}

/**
 * The picked parts as a request that reads well when pasted into Claude Code. Details always come along with their
 * item. When an item is picked without the one it sits in, that one's title is kept as a heading for context.
 */
export function planRequest(project: string, doc: PlanNode, picked: ReadonlySet<string>): string {
  const parts: { heading: string | null; within: string; text: string; note: boolean }[] = []
  let heading: string | null = null

  const hasPick = (item: PlanNode, id: string): boolean =>
    picked.has(id) || listsIn(item, id).some(({ node, path }) => openItems(node, path).some((inner) => hasPick(inner.item, inner.id)))
  const write = (item: PlanNode, id: string): string =>
    (item.content ?? []).flatMap((node, i) => {
      if (LISTS.includes(node.type)) {
        const inner = openItems(node, `${id}.${i}`).filter((x) => hasPick(x.item, x.id))
        return inner.map((x) => `- ${node.type === 'taskList' && picked.has(x.id) ? '[ ] ' : ''}${indent(write(x.item, x.id), '  ')}`)
      }
      // Without its own tick, an item is only here to say where the ones inside it belong.
      return plainText(node).trim() && (i === 0 || picked.has(id)) ? [blockMarkdown(node)] : []
    }).join('\n')
  const collect = (list: PlanNode, path: string, within: string[]) => {
    for (const { item, id } of openItems(list, path)) {
      if (picked.has(id)) parts.push({ heading, within: within.join(', '), text: write(item, id), note: false })
      else for (const { node, path: inner } of listsIn(item, id)) collect(node, inner, [...within, itemTitle(item)])
    }
  }
  ;(doc.content ?? []).forEach((block, b) => {
    if (block.type === 'heading') heading = plainText(block).trim() || null
    else if (LISTS.includes(block.type)) collect(block, `${b}`, [])
    else if (picked.has(`${b}`)) parts.push({ heading, within: '', text: blockMarkdown(block), note: true })
  })

  const items = parts.filter((p) => !p.note).length
  const out = [items === 0 ? `Here are my notes on ${project}.` : items === 1 ? `Please make this change in ${project}.` : `Please make these changes in ${project}.`]
  let n = 0
  let last: (typeof parts)[number] | null = null
  for (const part of parts) {
    const moved = part.heading !== (last?.heading ?? null)
    if (moved && part.heading && parts.length > 1) out.push(`## ${part.heading}`)
    if (part.within && (moved || part.within !== last?.within)) out.push(`### ${part.within}`)
    const lead = part.note || items === 1 ? '' : `${++n}. `
    const text = lead + indent(part.text, ' '.repeat(lead.length))
    const follows = last && lead && !last.note && !moved && part.within === last.within
    if (follows) out[out.length - 1] += `\n${text}`
    else out.push(text)
    last = part
  }
  return `${out.join('\n\n')}\n`
}
