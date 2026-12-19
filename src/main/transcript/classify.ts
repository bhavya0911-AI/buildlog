import type { Activity, ChangeType, FileChange, Point } from '@shared/types'

export const WORDS: Partial<Record<ChangeType, RegExp>> = {
  fix: /\b(?:fix|fixes|fixed|bug|bugs|broken|breaks?|doesn'?t work|does not work|isn'?t working|not working|not able|unable|can'?t|cannot|error|errors|issue|issues|crash(?:es|ing)?|wrong|fails?|failing|glitch|stuck|missing)\b/i,
  ui: /\b(?:ui|ux|design|layout|colou?rs?|font|typography|spacing|animations?|animate|buttons?|responsive|hover|padding|margin|align(?:ed|ment)?|icons?|styles?|theme|dark mode|light mode|tooltip|modal|sidebar|panel|visual(?:ly)?|look and feel|polish)\b/i,
  refactor: /\b(?:refactor|clean ?up|rename|simplify|reorgani[sz]e|restructure|extract|deduplicate|tidy)\b/i,
  feature: /\b(?:add|create|build|implement|make|support|introduce|generate|integrate|feature|include|allow|new)\b/i,
  docs: /\b(?:readme|docs?|documentation|write[- ]?up|changelog|guide)\b/i,
  test: /\b(?:tests?|test coverage|unit test|e2e)\b/i,
  config: /\b(?:config(?:ure|uration)?|set ?up|install|dependency|dependencies|upgrade|environment)\b/i,
  release: /\b(?:deploy|publish|release|host|go live|live on|push (?:it )?to (?:git|github|main)|commit|ship it)\b/i,
}

const FILE_KIND: [ChangeType, RegExp][] = [
  ['test', /(?:^|\/)(?:tests?|__tests__|e2e|spec)\/|\.(?:test|spec)\.[a-z]+$/i],
  ['docs', /\.(?:mdx?|txt|rst|adoc)$/i],
  ['config', /(?:^|\/)(?:package(?:-lock)?\.json|pnpm-lock\.yaml|yarn\.lock|[^/]*\.config\.[a-z]+|tsconfig[^/]*\.json|\.[a-z]+(?:rc|ignore)[^/]*|\.env[^/]*|vercel\.json|Dockerfile|[^/]+\.ya?ml|[^/]+\.toml)$/i],
  ['ui', /\.(?:css|scss|less|sass|html|svg|tsx|jsx|vue|svelte|astro|swift|xib|storyboard)$/i],
]

/** Claude's own notes about you and the project are not part of the project. */
const ownNotes = (file: FileChange) => /[\\/]\.claude[\\/]projects[\\/]/.test(file.path)

/** Whether a request changed anything. Questions often need commands to answer, but those only look. */
export const madeChanges = (files: FileChange[], activities: Activity[]): boolean => files.some((f) => !ownNotes(f)) || activities.some((a) => a.lasting)

/** An inferred label. It is based on the request's wording, the files touched and Claude's write-up. */
export function classifyChange(prompt: string, touched: FileChange[], activities: Activity[], points: Point[]): ChangeType[] {
  if (!madeChanges(touched, activities)) return ['discussion']
  const files = touched.filter((f) => !ownNotes(f))
  const did = (kind: Activity['kind']) => activities.some((a) => a.kind === kind && a.lasting)
  // Putting a finished app in place is setup, whatever the reply says the app can now do.
  const lasting = activities.filter((a) => a.lasting)
  if (!files.length && lasting.every((a) => /\b(?:ditto|cp|mv|rsync)\b/.test(a.title) && /(?:^|[\s"'=~])\/?Applications\b/.test(a.title))) return ['config']

  const score = new Map<ChangeType, number>()
  const bump = (type: ChangeType, by: number) => score.set(type, (score.get(type) ?? 0) + by)
  // Long pasted briefs mention everything; the opening carries the intent.
  const ask = prompt.slice(0, 700)
  for (const [type, pattern] of Object.entries(WORDS) as [ChangeType, RegExp][]) if (pattern.test(ask)) bump(type, 2)

  const share = new Map<ChangeType, number>()
  for (const file of files) {
    const type = FILE_KIND.find(([, pattern]) => pattern.test(file.displayPath))?.[0]
    if (type) share.set(type, (share.get(type) ?? 0) + 1)
  }
  for (const [type, count] of share) {
    const ratio = count / files.length
    if (type === 'ui') bump('ui', ratio >= 0.5 ? 1.5 : 0.5)
    else if (ratio === 1) bump(type, 4)
    else if (ratio >= 0.5) bump(type, 1.5)
  }
  const styled = files.filter((f) => /\.(?:css|scss|less|sass)$/i.test(f.displayPath)).length
  if (styled && styled >= files.length / 2) bump('ui', 2)
  const source = files.filter((f) => !/\.(?:mdx?|txt|json|ya?ml|toml)$|(?:^|\/)\.[^/]+$/i.test(f.displayPath))
  if (source.length && source.filter((f) => f.kind === 'created').length >= source.length / 2) bump('feature', 2)

  const count = (kind: Point['kind']) => points.filter((p) => p.kind === kind).length
  if (count('fix')) bump('fix', Math.min(2.5, count('fix')))
  if (count('feature')) bump('feature', Math.min(2, count('feature')))
  if (did('deploy')) bump('release', 3.5)
  else if (activities.some((a) => a.kind === 'git' && a.lasting && /\bgit (?:push|commit)|\bgh /.test(a.title))) bump('release', files.length ? 1.5 : 4)
  if (did('install') && !files.length) bump('config', 4)

  const ranked = [...score.entries()].filter(([, s]) => s >= 2).sort((a, b) => b[1] - a[1])
  // A script can change files without naming them. Short of installing or publishing, that is work on the project.
  const worked = files.length > 0 || lasting.some((a) => a.kind !== 'install' && a.kind !== 'deploy' && a.kind !== 'git')
  if (!ranked.length) return [worked ? 'feature' : 'config']
  const top = ranked[0]![1]
  return ranked.filter(([, s]) => s >= top * 0.7).slice(0, 2).map(([type]) => type)
}
