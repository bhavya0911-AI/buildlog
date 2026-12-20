/** The first lines of a text, and how many there are in all, without splitting the whole of it. */
export function firstLines(text: string, first: number): { head: string; total: number } {
  let total = 1
  let end = text.length
  for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', at + 1)) {
    if (total === first) end = at
    total++
  }
  return { head: text.slice(0, end), total }
}
