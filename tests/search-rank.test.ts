import { describe, expect, it } from 'vitest'
import { hasAllTerms, markTerms, rankSessions, searchTerms } from '../src/shared/search'
import type { SessionMatch } from '../src/shared/types'

const session = (id: string, title: string, updatedAt: number, projectName = 'potluck') => ({ id, title, projectName, updatedAt })
const match = (sessionId: string, best: SessionMatch['best']): SessionMatch => ({ sessionId, best, total: 1, hits: [] })

describe('search words', () => {
  it('splits a search into lower-case words, once each', () => {
    expect(searchTerms('Dark  MODE dark-mode!')).toEqual(['dark', 'mode'])
    expect(searchTerms('  ')).toEqual([])
  })

  it('matches every word at the start of a word', () => {
    expect(hasAllTerms('Wrong date on dinners', ['din', 'date'])).toBe(true)
    expect(hasAllTerms('Wrong date on dinners', ['inner'])).toBe(false)
    expect(hasAllTerms('Wrong date on dinners', ['date', 'lunch'])).toBe(false)
  })

  it('marks whole words, longest first', () => {
    expect(markTerms('The sidebar sits beside the side panel', ['side', 'sidebar'])).toBe('The \u0001sidebar\u0002 sits beside the \u0001side\u0002 panel')
    expect(markTerms('Café menu', ['cafe'])).toBe('Café menu')
    expect(markTerms('a.b (c)', searchTerms('('))).toBe('a.b (c)')
  })
})

describe('ranking sessions', () => {
  const sessions = [
    session('old-title', 'Sidebar spacing', 1),
    session('new-reply', 'Theme work', 9),
    session('mid-request', 'Header', 5),
    session('newer-request', 'Footer', 7),
    session('files', 'Cleanup', 8),
    session('project', 'Tidy up', 6, 'sidebar kit'),
  ]
  const matches = [match('new-reply', 'reply'), match('mid-request', 'request'), match('newer-request', 'request'), match('files', 'file'), match('old-title', 'reply')]

  it('puts names first, then your requests, then Claude, then files, newest first within each', () => {
    expect(rankSessions(sessions, matches, ['sidebar']).map((r) => r.session.id)).toEqual(['old-title', 'project', 'newer-request', 'mid-request', 'new-reply', 'files'])
  })

  it('leaves out sessions the list no longer has, and keeps only the best few', () => {
    expect(rankSessions(sessions, [match('gone', 'request')], ['zzz'])).toEqual([])
    expect(rankSessions(sessions, matches, ['sidebar'], 2)).toHaveLength(2)
  })
})
