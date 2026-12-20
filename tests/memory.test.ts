import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Store } from '../src/main/db'
import { SyncEngine } from '../src/main/sync/engine'
import { readLines } from '../src/main/transcript/reader'
import { firstLines } from '../src/renderer/src/lib/lines'
import { layOut, pick, topOf, type Group } from '../src/renderer/src/lib/rows'
import { shopSession, tempDir } from './transcript'

// What keeps memory the same however long the history is.
let dir: string
beforeEach(() => { dir = tempDir() })
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('long lists', () => {
  const groups: Group[] = Array.from({ length: 50 }, (_, g) => ({ key: `day${g}`, ids: Array.from({ length: 100 }, (_, i) => `${g}:${i}`) }))
  const layout = layOut(groups, 40, (id) => (id.endsWith(':0') ? 200 : 100))
  const height = (pieces: ReturnType<typeof pick>) => pieces.reduce((sum, p) => sum + ('gap' in p ? p.gap : 40 + p.parts.reduce((n, part) => n + ('gap' in part ? part.gap : part.row === 0 ? 200 : 100), 0)), 0)
  const rows = (pieces: ReturnType<typeof pick>) => pieces.flatMap((p) => ('parts' in p ? p.parts.flatMap((part) => ('row' in part ? [groups[p.group]!.ids[part.row]!] : [])) : []))

  it('places every row', () => {
    expect(layout.total).toBe(50 * (40 + 200 + 99 * 100))
    expect(topOf(layout, '0:0')).toBe(40)
    expect(topOf(layout, '0:1')).toBe(240)
    expect(topOf(layout, '1:0')).toBe(10_140 + 40)
    expect(topOf(layout, 'gone')).toBe(null)
  })
  it('draws only the rows near the view, and leaves the same room for the rest', () => {
    for (const from of [0, 10_000, 250_000, layout.total - 800]) {
      const pieces = pick(layout, groups, from, from + 800, new Set())
      expect(rows(pieces).length).toBeLessThanOrEqual(11)
      expect(height(pieces)).toBe(layout.total)
    }
  })
  it('keeps open rows wherever they are', () => {
    const pieces = pick(layout, groups, 0, 800, new Set(['30:7']))
    expect(rows(pieces)).toContain('30:7')
    expect(height(pieces)).toBe(layout.total)
  })
})

describe('long text', () => {
  it('cuts a diff after its first lines and counts the rest', () => {
    const text = Array.from({ length: 500 }, (_, i) => `+line ${i}`).join('\n')
    const { head, total } = firstLines(text, 120)
    expect(head).toBe(text.split('\n').slice(0, 120).join('\n'))
    expect(total).toBe(500)
    expect(firstLines('one\ntwo', 120)).toEqual({ head: 'one\ntwo', total: 2 })
    expect(firstLines('', 120)).toEqual({ head: '', total: 1 })
  })
  it('reads a file line by line, across the edges of what is read at once', () => {
    const lines = ['é'.repeat(400_000), 'short', '', '😀'.repeat(200_000), 'last']
    writeFileSync(join(dir, 'a.jsonl'), lines.join('\n'))
    expect([...readLines(join(dir, 'a.jsonl'))].filter(Boolean)).toEqual(lines.filter(Boolean))
  })
})

describe('asking for one thing', () => {
  it('finds the same session and project as the whole list, and keeps window settings', async () => {
    const store = new Store(join(dir, 'test.db'))
    const engine = new SyncEngine(store, { home: dir, env: {}, autoSync: false })
    shopSession().save(join(dir, '.claude'))
    await engine.scan()
    const project = store.projects()[0]!
    expect(store.session(project.sessions[0]!.id)).toEqual(project.sessions[0])
    expect(store.projects(undefined, undefined, project.id)).toEqual([project])
    expect(store.session('gone')).toBe(null)
    expect(store.projects(undefined, undefined, 'gone')).toEqual([])
    expect(store.prefs()).toEqual({})
    store.savePrefs({ 'width:sidebar': '300' })
    expect(store.prefs()).toEqual({ 'width:sidebar': '300' })
    engine.stop()
    store.close()
  })
})
