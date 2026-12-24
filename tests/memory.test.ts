import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { readLines } from '../src/main/transcript/reader'
import { firstLines } from '../src/renderer/src/lib/lines'
import { layOut, pick, topOf, type Group } from '../src/renderer/src/lib/rows'
import { dir, load, put, store, useHome } from './home'
import { shopSession } from './transcript'

// What keeps memory the same however long the history is.
useHome()

describe('long lists', () => {
  const groups: Group[] = Array.from({ length: 50 }, (_, g) => ({ key: `day${g}`, ids: Array.from({ length: 100 }, (_, i) => `${g}:${i}`) }))
  const tall = (id: string) => (id.endsWith(':0') ? 200 : 100)
  const layout = layOut(groups, 40, tall)
  /** The rows that are drawn, and the height of everything with the gaps. */
  function drawn(from: number, open: string[] = []) {
    const rows: string[] = []
    let height = 0
    for (const piece of pick(layout, groups, from, from + 800, new Set(open))) {
      if ('gap' in piece) { height += piece.gap; continue }
      height += 40
      for (const part of piece.parts) {
        if ('row' in part) rows.push(groups[piece.group]!.ids[part.row]!)
        height += 'gap' in part ? part.gap : tall(rows.at(-1)!)
      }
    }
    return { rows, height }
  }

  it('places every row, and draws only the ones near the view or open', () => {
    expect(layout.total).toBe(50 * (40 + 200 + 99 * 100))
    expect(['0:0', '0:1', '1:0', 'gone'].map((id) => topOf(layout, id))).toEqual([40, 240, 10_180, null])
    for (const from of [0, 10_000, 250_000, layout.total - 800]) {
      const { rows, height } = drawn(from)
      expect(rows.length).toBeLessThanOrEqual(11)
      expect(height).toBe(layout.total)
    }
    const { rows, height } = drawn(0, ['30:7'])
    expect(rows).toContain('30:7')
    expect(height).toBe(layout.total)
  })
})

it('cuts long text after its first lines, and reads files across the edges of what is read at once', () => {
  const text = Array.from({ length: 500 }, (_, i) => `+line ${i}`)
  expect(firstLines(text.join('\n'), 120)).toEqual({ head: text.slice(0, 120).join('\n'), total: 500 })
  expect(firstLines('one\ntwo', 120)).toEqual({ head: 'one\ntwo', total: 2 })
  expect(firstLines('', 120)).toEqual({ head: '', total: 1 })
  const lines = ['é'.repeat(400_000), 'short', '', '😀'.repeat(200_000), 'last']
  expect([...readLines(put(join(dir, 'a.jsonl'), lines.join('\n')))].filter(Boolean)).toEqual(lines.filter(Boolean))
})

it('finds one session or project as the whole list has it, and keeps window settings', async () => {
  const session = await load(shopSession())
  const [project] = store.projects()
  expect(project!.sessions).toEqual([session])
  expect(store.projects(undefined, undefined, project!.id)).toEqual([project])
  expect([store.session('gone'), store.projects(undefined, undefined, 'gone'), store.prefs()]).toEqual([null, [], {}])
  store.savePrefs({ 'width:sidebar': '300' })
  expect(store.prefs()).toEqual({ 'width:sidebar': '300' })
})
