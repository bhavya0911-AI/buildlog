import type { Change, ChangeKind, EntrySummary, Label, NewsDetail, ProjectSummary } from '@shared/types'
import type { Store } from './db'
import { oldestFirst } from './story/collect'
import { WORDS } from './transcript/classify'
import { clip, sentences, stripMarkdown } from './transcript/text'

/**
 * What is new in a project, newest first. Written on this computer from what Claude said at the
 * time: the line that describes the change is kept, and everything about the work around it is not.
 */
export function whatsNew(store: Store, project: ProjectSummary): Change[] {
  const seen = new Set<string>()
  const changes: Change[] = []
  const began = Math.min(...project.sessions.map((s) => s.startedAt))
  for (const session of [...project.sessions].sort(oldestFirst)) {
    const reports = store.reports(session.id)
    for (const entry of store.entries(session.id, session.syncState === 'live')) {
      if (seen.has(entry.id) || entry.kind !== 'prompt' || !entry.counted || entry.rewound || entry.status === 'working' || entry.status === 'failed') continue
      seen.add(entry.id)
      const change = describe(entry, reports.get(entry.id) ?? '', session.startedAt === began ? project.name : null)
      if (!change) continue
      changes.push({
        sessionId: session.id, sessionTitle: session.title, entryId: entry.id, seq: entry.seq, ts: entry.ts, kind: change.kind, text: change.text,
        details: change.details.filter((d) => !same(d.text, change.text)).slice(0, 6), files: entry.files.map((f) => f.displayPath),
      })
    }
  }
  return changes.sort((a, b) => b.ts - a.ts || b.seq - a.seq)
}

type Described = Pick<EntrySummary, 'seq' | 'prompt' | 'summary' | 'types' | 'files' | 'fileCount'>

/** What a request changed, or null when it changed nothing in the app or its reply never says what. `began` names the project if this is its first session. */
function describe(entry: Described, report: string, began: string | null): { kind: ChangeKind; text: string; details: NewsDetail[] } | null {
  if (!changedTheApp(entry)) return null
  const { intro, details } = read(report)
  // The request a project began with rarely says what was made in one line.
  const first = began !== null && entry.seq === 1 && entry.fileCount >= 10
  const text = first ? `The first version of ${began}` : headline([...sentences(entry.summary), ...intro], entry.fileCount ? details : [])
  return text ? { kind: kindOf(text, entry, details), text, details } : null
}

/** Files a request under one label, the same one it has in What's new. A change to the app counts for more than the work around it. */
export function labelOf(entry: Described, report: string, began: string | null): Label {
  if (entry.types.every((t) => t === 'discussion')) return 'discussion'
  if (!changedTheApp(entry)) return 'other'
  const kind = describe(entry, report, began)?.kind
  if (kind && kind !== 'removed') return kind
  // Nothing on record and nothing said about it: not something to call new.
  if (!kind && !entry.fileCount) return 'other'
  const type = entry.types.find((t) => t === 'feature' || t === 'fix' || t === 'ui')
  return type === 'fix' ? 'fixed' : type === 'ui' ? 'design' : 'new'
}

const NOT_APP = /\.(?:mdx?|txt|rst|adoc|log|csv|pdf|lock)$|(?:^|\/)(?:tests?|__tests__|e2e|spec|docs?|\.claude|\.github|\.vscode)\/|\.(?:test|spec)\.\w+$|(?:^|\/)(?:package(?:-lock)?\.json|tsconfig[^/]*\.json|[^/]+\.config\.\w+|\.[^/]+)$/i

const PUBLISH = /\b(?:merge|publish|deploy|push|commit|release|go live|install)\b/i

/** Publishing, setup, tests and notes are work on the project, not something new in it. */
function changedTheApp(entry: Described): boolean {
  if (!entry.types.some((t) => t === 'feature' || t === 'fix' || t === 'ui')) return false
  // Publishing repeats what the request before it already said.
  if (!entry.fileCount && (entry.types[0] === 'release' || PUBLISH.test(entry.prompt.slice(0, 200)))) return false
  if (/\bmerged\b/i.test(sentences(entry.summary)[0] ?? '')) return false
  return entry.fileCount === 0 || entry.fileCount > entry.files.length || entry.files.some((f) => !NOT_APP.test(f.displayPath))
}

/** Sections of a reply that are about the work, not the result. */
const ASIDE = /\b(?:check(?:s|ed|ing)?|test(?:s|ed|ing)?|verif\w+|before (?:you|i|we|installing)|good to know|worth knowing|notes?|next|later|questions?|decisions?|install\w*|deploy\w*|publish\w*|not (?:done|tested|yet|checked|verified|changed)|left (?:out|alone)|what (?:was|went) wrong|cause|why|differences?|recreat\w+|to try|try it|how to|how i|limits?|limitations?|known|still|heads[- ]up|please|if you|future|backups?|files?|summary|running|run it|tomorrow|clipboard|readme|simulator|i|kept|needed|as before|not included)\b/i
/** Where things stand, rather than what is new. */
const STATUS = /\b(?:localhost|commit(?:s|ted)?(?! mono)|deploy(?:s|ed|ment)?|merged?|pull requests?|branch(?:es)?|live site|this mac|your mac|on your computer|not (?:yet )?(?:installed|published|live|tested|verified|checked)|isn['’]t installed|untested|unchanged|(?:tests?|checks?|builds?) (?:all )?pass(?:es|ed)?|\d+ (?:automated )?tests|passed|type ?check|console errors?|no errors|screenshots?|made-up|(?:i|i['’]ve) (?:tested|checked|verified|tried|looked|clicked|opened|ran|couldn['’]t|haven['’]t|didn['’]t|left|kept|sent|saved)|should i|want me|you (?:don['’]t|do not) (?:need|have) to|no response|nothing (?:is|was|has)|no (?:project )?(?:files?|code)|memory|applications folder|in applications|restart(?:ed)?|the server|dev server|quit|ask me|(?:new|this|production|test) (?:version|build)|packaged|(?:is|are) (?:now )?installed|bundle|items? \d+|this list|only you can|locally|test(?:ing)? link|share link|dist\/|first launch|open the app|(?:still )?works? as (?:before|it did)|ready (?:for review|to (?:try|test))|readme|changelog file)\b/i

const ITEM = /^(\s*)(?:[-*+•]|\d+[.)])\s+(.*)$/
const HEADING = /^\s*(?:#{1,6}\s+(.+?)\s*#*|\*\*([^*]+?)\*\*:?|(?:\d+\.\s+)?\*\*([^*]+?)\*\*)\s*$/

/** Splits a reply into its opening lines and the points that describe the result. */
export function read(report: string): { intro: string[]; details: NewsDetail[] } {
  const intro: string[] = []
  const details: NewsDetail[] = []
  let opening = true
  let aside = false
  let columns: string[] | null = null
  for (const line of report.replace(/```[\s\S]*?(?:```|$)/g, '').split('\n')) {
    if (!line.trim()) {
      columns = null
      continue
    }
    const heading = HEADING.exec(line)
    if (heading) {
      opening = false
      aside = ASIDE.test(heading[1] ?? heading[2] ?? heading[3] ?? '')
      continue
    }
    if (/^\s*\|/.test(line)) {
      opening = false
      const cells = line.trim().replace(/^\||\|$/g, '').split('|').map((c) => stripMarkdown(c).trim())
      if (cells.every((c) => /^:?-+:?$/.test(c))) continue
      if (!columns) columns = cells
      else if (!aside) {
        const [title, text] = cells.slice(/^(?:#|no\.?|)$/i.test(columns[0]!) ? 1 : 0)
        if (title && text && text.split(/\s+/).length >= 4) add(details, title, text)
      }
      continue
    }
    const item = ITEM.exec(line)
    if (item) {
      opening = false
      // Deeper points explain the one above them.
      if (!aside && item[1]!.length < 2) {
        const lead = /^\*\*(.+?)\*\*(:?)\s*(.*)$/.exec(item[2]!)
        const title = lead && (lead[2] || /:$/.test(lead[1]!)) ? lead[1]!.replace(/:$/, '') : null
        if (!title || !ASIDE.test(title)) add(details, title && stripMarkdown(title), stripMarkdown(title ? lead![3]! : item[2]!))
      }
      continue
    }
    // A paragraph that opens with a bold label is a point of its own.
    const labelled = /^\*\*([^*]{3,60}?):?\*\*:?\s+(\S.*)$/.exec(line)
    if (labelled && /:\*\*|\*\*:|[.]\*\*/.test(line)) {
      opening = false
      aside = ASIDE.test(labelled[1]!)
      if (!aside) add(details, labelled[1]!.replace(/^\d+\.\s*|\.$/g, ''), stripMarkdown(labelled[2]!))
      continue
    }
    if (opening && intro.length < 5) intro.push(...sentences(stripMarkdown(line)))
  }
  return { intro, details }
}

function add(details: NewsDetail[], title: string | null, text: string): void {
  let kept = ''
  for (const sentence of sentences(text)) {
    if (STATUS.test(sentence) || /\bI\b|\?$/.test(sentence) || (kept && kept.length + sentence.length > 170)) break
    kept = kept ? `${kept} ${sentence}` : sentence
  }
  kept = kept.replace(/\s*\([^)]*$|:$/, '').trim()
  if (kept.length < 12 || details.some((d) => same(d.text, kept))) return
  details.push({ title: title && title.length <= 60 ? title : null, text: capital(clip(kept, 200)) })
}

const capital = (text: string) => text.replace(/^["'“(]*[a-z]/, (c) => c.toUpperCase())
const same = (a: string, b: string) => a.toLowerCase().replace(/\W+/g, '') === b.toLowerCase().replace(/\W+/g, '')

/** "The new tab is built and tested, but not installed" says that there is a new tab. */
const TAILS: [RegExp, string][] = [
  [/^(?:done|fixed|all done|great|ok(?:ay)?|it(?:['’]s| is) (?:fixed|done|built|working)|a small fix|also|and|so)\b\s*[:.,!—–-]+\s*/i, ''],
  [/\s*\((?:[^()]*\b(?:localhost|live|commit|tested)\b[^()]*)\)/gi, ''],
  [/,? (?:and |but )?(?:it|they|both|these|the copy|nothing)(?:['’]s|['’]re| is| are| has| have)? (?:still |now |only |all |both )*(?:not |n['’]t )?(?:yet )?(?:installed|committed|deployed|published|live|passed|tested|works?|running|on (?:this|your|localhost))\b.*$/i, ''],
  [/,? but (?:it(?:['’]s| is) |they(?:['’]re| are) )?not (?:yet )?(?:installed|published|deployed|live|committed)\b.*$/i, ''],
  [/,? and I(?:['’]ve| have)? .*$/i, ''],
  [/,? (?:and|with) (?:all )?(?:the )?(?:\d+ )?(?:automated )?tests (?:all )?pass\w*.*$/i, ''],
  [/,? and (?:your )?(?:existing|old|saved) .{3,40} as (?:before|they were)\b.*$/i, ''],
  [/ (?:is|are) (?:now )?built into (?:a|the) new \S+ (?:app|version)\b.*$/i, ''],
  [/ (?:works?|runs?|is|are) (?:now |both |all )?(?:running |live |ready |ready to try )?(?:on|at|in) (?:the editor at )?(?:https?:\/\/)?localhost\S*?(?=[,.;\s]|$),?/i, ''],
  [/,? (?:on|at) (?:https?:\/\/)?localhost[^\s,;]*/gi, ''],
  [/ (?:is|are) (?:now |both |all )?(?:in|part of) (?:your |the )?(?:\w+ )?(?:project|app|code)\b.*$/i, ''],
  [/ (?:is|are) (?:now |both |all )?(?:built|done|ready|finished|in place|working|running|complete)\b(?: (?:and|in|into|on|with|for|but|to)\b.*)?$/i, ''],
  [/^I(?:['’]ve| have)? (?:also |now )?(?=(?:added|built|made|changed|moved|renamed|removed|replaced|fixed|redesigned|switched|improved|updated|simplified)\b)/i, ''],
]

function tidy(sentence: string): string {
  let text = stripMarkdown(sentence).replace(/\s+/g, ' ').trim().replace(/[.!:]+$/, '')
  for (const [pattern, to] of TAILS) text = text.replace(pattern, to)
  return capital(text.replace(/\s+([,.])/g, '$1').replace(/^All (?=two|three|four|five|six|seven|eight|nine|ten|\d)/i, '').replace(/(?: now)?[\s,;:.]+$| now$/, '').trim())
}

/** The sentence that best says what is new, or nothing when the reply only talks about the work. */
export function headline(said: string[], details: NewsDetail[]): string | null {
  let best: { text: string; score: number } | null = null
  const consider = (sentence: string, score: number) => {
    const text = tidy(sentence)
    if (text.length < 12 || !/\s/.test(text) || text.endsWith('?') || STATUS.test(text)) return
    if (/^(?:you(?:['’]ll| can(?! now)| should| need)|if|when|to|next|here|there(?:['’]s| is| are)?|your|work|one(?! [\w ]{3,40} replace[sd]\b)|once|until|its|open|click|press|pick|use|drag|copy|send|share)\b/i.test(text)) score -= 3
    if (/^(?:you can now|added|new|the new|built|redesigned|removed|renamed)\b/i.test(text)) score += 2
    if (/\b(?:now|new|no longer)\b/i.test(text)) score += 2
    if (/^(?:it|this|that|these|those|they|both|all (?:\w+ )?(?:are|of)|everything|each|same)\b/i.test(text)) score -= 4
    if (/\bI\b/.test(text)) score -= 3
    if (text.length > 170) score -= 2
    if (!best || score > best.score) best = { text, score }
  }
  said.slice(0, 8).forEach((s, i) => consider(s, 3 - i * 0.5))
  if (!best || (best as { score: number }).score < 0) for (const d of details) consider(d.text, 0)
  const found = best as { text: string; score: number } | null
  return found && found.score >= 0 ? clip(found.text, 180) : null
}

const GONE = /^(?:removed|deleted|took out)\b|\b(?:is|are|was|were|has been|have been) (?:now )?(?:gone|removed|deleted)\b/i
const FIX = /^fixed\b|\bstill (?:put|said|showed)\b|\bno longer\b|\binstead of\b.*\b(?:wrong|empty|broken|cut off|leaving|losing)\b/i
const LOOKS = /\b(?:animat\w+|motion|themes?|fonts?|typeface|(?:main|body) text|colou?rs?|icons?|logo|layout|spacing|tight(?:er|ened)|contrast|shadows?|redesign\w*|restyled|look(?:s)?|renam\w+|reads?|dark mode|light mode|buttons? (?:is|are))\b/i

function kindOf(text: string, entry: Described, details: NewsDetail[]): ChangeKind {
  if (GONE.test(text)) return 'removed'
  // A reply that also mentions fixes does not make a new page a fix. You have to have asked for one.
  if (FIX.test(text) || (entry.types[0] === 'fix' && WORDS.fix!.test(entry.prompt))) return 'fixed'
  if (/^(?:you can now|added|the first version)\b/i.test(text)) return 'new'
  return entry.types[0] === 'ui' || LOOKS.test(text) || details.slice(0, 3).some((d) => /\bthemes?\b/i.test(`${d.title} ${d.text}`)) ? 'design' : 'new'
}
