import { structuredPatch } from 'diff'

export interface Hunk {
  oldStart: number
  oldLines: number
  newStart: number
  newLines: number
  lines: string[]
}

export interface PatchInfo {
  patch: string | null
  additions: number
  deletions: number
  truncated: boolean
}

const MAX_PATCH = 60_000
const MAX_LINE = 600

export function fromHunks(hunks: Hunk[]): PatchInfo {
  let additions = 0
  let deletions = 0
  let size = 0
  let truncated = false
  const out: string[] = []
  for (const hunk of hunks) {
    if (!Array.isArray(hunk?.lines)) continue
    const header = `@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@`
    if (size < MAX_PATCH) out.push(header)
    for (const line of hunk.lines) {
      if (line[0] === '+') additions++
      else if (line[0] === '-') deletions++
      if (size >= MAX_PATCH) {
        truncated = true
        continue
      }
      const shown = line.length > MAX_LINE ? `${line.slice(0, MAX_LINE)}…` : line
      out.push(shown)
      size += shown.length + 1
    }
  }
  return { patch: out.length ? out.join('\n') : null, additions, deletions, truncated }
}

export function fromContents(before: string, after: string): PatchInfo {
  // Very large files: counting is enough, a diff would stall the import.
  const result = before.length + after.length > 2_000_000 ? null : structuredPatch('a', 'b', before, after, '', '', { context: 3, timeout: 1500 })
  if (!result) return { patch: null, additions: 0, deletions: 0, truncated: true }
  return fromHunks(result.hunks.map((h) => ({ ...h, lines: h.lines.filter((l) => !l.startsWith('\\')) })))
}

export function fromNewFile(content: string): PatchInfo {
  const lines = content.replace(/\n$/, '').split('\n')
  if (content === '') return { patch: null, additions: 0, deletions: 0, truncated: false }
  return fromHunks([{ oldStart: 0, oldLines: 0, newStart: 1, newLines: lines.length, lines: lines.map((l) => `+${l}`) }])
}

/** Several edits to one file, as one. */
export const joinPatches = (parts: PatchInfo[]): PatchInfo => ({
  patch: parts.map((p) => p.patch).filter(Boolean).join('\n') || null,
  additions: parts.reduce((n, p) => n + p.additions, 0),
  deletions: parts.reduce((n, p) => n + p.deletions, 0),
  truncated: parts.some((p) => p.truncated),
})
