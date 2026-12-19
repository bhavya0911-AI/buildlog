import type { ActivityKind, FileChangeKind, Outcome } from '@shared/types'

const KIND_RULES: [ActivityKind, RegExp][] = [
  ['test', /\b(?:vitest|jest|mocha|pytest|playwright test|cypress run|rspec|phpunit|go test|cargo test|swift test|deno test|bun test|node --test|ava)\b|\b(?:npm|pnpm|yarn|bun)(?: run)? (?:test|e2e)\b|\bxcodebuild\b.*\btest\b/],
  ['deploy', /\b(?:vercel(?![\w./-]| (?:ls|list|inspect|logs|whoami|env))|netlify deploy|wrangler (?:deploy|publish)|fly deploy|firebase deploy|kubectl apply|terraform apply|npm publish|eas (?:build|submit))\b/],
  ['build', /\b(?:npm|pnpm|yarn|bun)(?: run)? build\b|\b(?:vite|next|astro|electron-vite|tsup|rollup|webpack|turbo(?: run)?) build\b|\b(?:cargo|go|swift|docker|docker compose) build\b|\bxcodebuild\b|\bmake(?:\s|$)|\belectron-builder\b/],
  ['check', /\b(?:tsc|eslint|biome|prettier|ruff|mypy|clippy|stylelint|oxlint|shellcheck)\b|\b(?:npm|pnpm|yarn|bun)(?: run)? (?:lint|typecheck|type-check|check|format)\b/],
  ['install', /\b(?:npm|pnpm|yarn|bun) (?:i|install|add|ci|remove|uninstall)\b|\b(?:pip3?|uv|poetry|brew|gem|cargo|go|apt(?:-get)?) (?:install|add|get)\b|\bnpx(?: -y)? (?:create-|shadcn|skills add)/],
  ['git', /\bgit (?:commit|push|pull|merge|rebase|checkout|switch|init|clone|tag|reset|revert|stash|cherry-pick|remote add|branch -[dDmM])\b|\bgh (?:repo|pr|release|issue) (?:create|merge|close|edit)\b/],
  ['file', /(?:^|[;&|\n(]\s*)(?:rm|mv|cp|mkdir|touch|rmdir|ln|chmod|unzip|tar)\s|\bsed -i|\btee\b/],
]

const ROUTINE_HEAD =
  /^(?:ls|ll|cat|head|tail|grep|rg|ug|ugrep|find|fd|pwd|cd|echo|printf|which|whereis|type|wc|tree|stat|file|du|df|env|printenv|date|sleep|sort|uniq|cut|awk|jq|diff|cmp|md5|shasum|ps|lsof|uname|sw_vers|whoami|hostname|id|true|test|\[|export|set|source|\.|for|do|done|if|then|else|fi|while|read|open|command|xargs|tr|column|less|more|basename|dirname|realpath|readlink|strings|sips|mdls)$/
const ROUTINE_FULL =
  /^(?:git (?:status|log|diff|show|branch|remote|rev-parse|config --get|ls-files|blame|fetch)\b|sed -n\b|curl\b|(?:node|npm|pnpm|yarn|bun|python3?|claude|git|gh|vercel) (?:-v|--version|-V|whoami|auth status|ls|list|view|root|config get)\b|gh (?:auth status|repo view|pr view|pr list|api)\b)/

/** Remove heredoc bodies, so their contents are never mistaken for commands. */
export function stripHeredocs(command: string): string {
  return command.replace(/<<-?\s*(['"]?)([A-Za-z_][\w-]*)\1([^\n]*)\n[\s\S]*?\n\s*\2(?=\s|$|\))/g, '<<$2$3')
}

/** The steps of a command, with separators inside quotes left alone. */
const split = (command: string): string[] =>
  command
    .replace(/(["'])(?:\\.|(?!\1)[^\\])*\1/g, (quoted) => quoted.replace(/[;&|\n]/g, ' '))
    .split(/\s*(?:&&|\|\||;|\||\n|(?<![>&\d])&(?![>&\d]))\s*/)

export function commandSegments(command: string): string[] {
  return split(stripHeredocs(command))
    .map((part) => part.replace(/^[({\s]+/, '').replace(/^[A-Za-z_]\w*="?\$\((?!\()/, '').replace(/^(?:[A-Za-z_]\w*=(?:"[^"]*"|'[^']*'|(?!["'])\S*)\s+)+/, '').trim())
    .filter((part) => part && !part.startsWith('#') && !/^[A-Za-z_]\w*=(?:"[^"]*"|'[^']*'|\S*)$/.test(part))
}

export function classifyCommand(command: string): ActivityKind {
  const body = stripHeredocs(command)
  for (const [kind, pattern] of KIND_RULES) if (pattern.test(body)) return kind
  return 'run'
}

export function isRoutine(command: string): boolean {
  if (/(?:^|[^<>&\d])>>?\s*(?!\/dev\/null|&)[^\s&]/.test(stripHeredocs(command).replace(/(["'])(?:\\.|(?!\1)[^\\])*\1/g, ''))) return false
  const parts = commandSegments(command)
  return parts.every((part) => ROUTINE_HEAD.test(part.split(/\s/)[0]!) || ROUTINE_FULL.test(part))
}

/** A key that lets us recognise a retry of the same command. */
export function commandKey(command: string): string {
  const part = commandSegments(command).find((p) => !ROUTINE_HEAD.test(p.split(/\s/)[0]!)) ?? command
  return part.split(/\s+/).filter((word) => !word.startsWith('-')).slice(0, 3).join(' ')
}

const strip = (text: string) => text.replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '')

/** One line that says how a command went, taken from its own output. */
export function describeResult(kind: ActivityKind, output: string, outcome: Outcome): string | null {
  const text = strip(output)
  if (outcome === 'error') {
    const exit = /Exit code (\d+)/.exec(text)
    const ts = text.match(/error TS\d+/g)?.length
    if (ts) return `${ts} type ${ts === 1 ? 'error' : 'errors'}`
    const line = text
      .split('\n')
      .map((l) => l.trim())
      .find((l) => /\b(?:error|failed|cannot|not found|denied|no such|unable|fatal|exception|missing)\b/i.test(l) && !/^Exit code \d+$/.test(l))
    if (line) return line.replace(/^Error:\s*(?=Error)/, '').slice(0, 200)
    return exit ? `Exited with code ${exit[1]}` : null
  }
  if (kind === 'test') {
    const passed = [...text.matchAll(/(\d+) pass(?:ed|ing)?\b/gi)].at(-1)?.[1] ?? /# pass (\d+)/.exec(text)?.[1]
    const failed = [...text.matchAll(/(\d+) fail(?:ed|ing|ures?)?\b/gi)].at(-1)?.[1] ?? /# fail (\d+)/.exec(text)?.[1]
    const bits = [passed && `${passed} passed`, failed && failed !== '0' && `${failed} failed`].filter(Boolean)
    if (bits.length) return bits.join(', ')
  }
  if (kind === 'build') {
    const built = /(?:built|compiled|done|finished)[^\n]{0,40}? in ([\d.]+ ?m?s)\b/i.exec(text)
    if (built) return `Built in ${built[1]}`
  }
  if (kind === 'check') {
    const errors = text.match(/error TS\d+/g)?.length
    if (errors) return `${errors} type ${errors === 1 ? 'error' : 'errors'}`
    const problems = /(\d+) problems?/.exec(text)
    if (problems) return `${problems[1]} problems`
    if (!text.trim()) return 'No problems reported'
  }
  if (kind === 'install') {
    const added = /added (\d+) packages?/.exec(text)
    if (added) return `Added ${added[1]} ${added[1] === '1' ? 'package' : 'packages'}`
  }
  if (kind === 'git') {
    const commit = /^\[([^\s\]]+)(?: \(root-commit\))? ([0-9a-f]{7,})\] (.+)$/m.exec(text)
    if (commit) return `Committed ${commit[2]}: ${commit[3]}`.slice(0, 160)
    const push = /^\s*(?:\*|[0-9a-f.+]+)\s+(?:\[new branch\]\s+)?\S+\s+->\s+(\S+)/m.exec(text)
    if (push) return `Pushed to ${push[1]}`
  }
  if (kind === 'deploy') {
    const url = /https:\/\/[^\s"')]+\.(?:vercel\.app|netlify\.app|pages\.dev|workers\.dev|fly\.dev|web\.app)\b/.exec(text)
    if (url) return url[0]
  }
  return null
}

export interface ShellFileOp {
  path: string
  kind: FileChangeKind
  /** Full contents, when a quoted heredoc spelled them out. */
  content: string | null
}

const words = (text: string): string[] =>
  (text.match(/"(?:\\.|[^"\\])*"|'[^']*'|(?:\\.|[^\s"'\\])+/g) ?? []).map((w) => w.replace(/^(["'])([\s\S]*)\1$/, '$2').replace(/\\(.)/g, '$1'))

const usable = (path: string) =>
  path !== '' && !/[*?$`{}<>|=]/.test(path) && !path.startsWith('-') && !/^&?\d$/.test(path) && path !== '.' && path !== '..' && !path.endsWith('/') && !path.startsWith('/dev/') && !/(?:^|\/)(?:node_modules|\.git|dist|\.next|\.vite)(?:\/|$)/.test(path)

interface Step {
  text: string
  /** Where the step runs, after every "cd" before it. Null when that is not known. */
  cwd: string | null
  /** What a heredoc fed into it. */
  input: { body: string; quoted: boolean } | null
}

/** Follows "cd" and fills in plain variables, so "cd $S" or "> $S/a.mjs" is known to be a temporary folder. */
function walk(command: string, start: string | null): Step[] {
  const bodies: NonNullable<Step['input']>[] = []
  const flat = command.replace(/<<-?\s*(['"]?)([A-Za-z_][\w-]*)\1([^\n]*)\n([\s\S]*?)\n\s*\2(?=\s|$|\))/g, (_, quote: string, _tag, rest: string, body: string) => {
    bodies.push({ body, quoted: quote !== '' })
    return `<<@${bodies.length - 1}@${rest}`
  })
  const vars = new Map<string, string>()
  const fill = (text: string) => text.replace(/\$(?:\{(\w+)\}|(\w+))/g, (all, a?: string, b?: string) => vars.get((a ?? b)!) ?? all)
  let cwd = start
  const steps: Step[] = []
  for (const part of split(flat)) {
    let text = part.replace(/^(?:[({\s]+|(?:do|then|else|if|while)\s+)+/, '').trim()
    for (let set; (set = /^(?:export\s+)?([A-Za-z_]\w*)=("[^"]*"|'[^']*'|[^\s"'()`]*)(?:\s+|$)/.exec(text)); text = text.slice(set[0].length)) {
      vars.set(set[1]!, set[2]!.startsWith("'") ? set[2]!.slice(1, -1) : fill(set[2]!.replace(/^"|"$/g, '')))
    }
    if (!text || text.startsWith('#')) continue
    text = fill(text)
    const [head, ...rest] = words(text)
    if (head === 'cd') {
      const to = rest.find((t) => !t.startsWith('-'))
      cwd = to ? at(to, cwd) : null
      continue
    }
    const fed = /<<@(\d+)@/.exec(text)
    steps.push({ text: text.replace(/<<@\d+@/, ' '), cwd, input: fed ? bodies[+fed[1]!]! : null })
  }
  return steps
}

const at = (path: string, cwd: string | null): string => (/^(?:[\\/~]|[A-Za-z]:|\$)/.test(path) || cwd === null ? path : `${cwd.replace(/\/$/, '')}/${path.replace(/^(?:\.\/)+/, '')}`)

/** The file a step sends its output to. */
const output = (text: string): { path: string; append: boolean } | null => {
  // An arrow inside quoted code, such as "() => 1", is not a redirect.
  const bare = text.replace(/(>\s*)?(["'])(?:\\.|(?!\2)[^\\])*\2/g, (quoted, target?: string) => (target ? quoted : '""'))
  for (const match of bare.matchAll(/(?:^|[^<>&\d-])(>>?)\s*("[^"]+"|'[^']+'|[^\s&|;<>()]+)/g)) {
    const path = words(match[2]!)[0]
    if (path && path !== '/dev/null') return { path, append: match[1] === '>>' }
  }
  return null
}

/**
 * Works out which files a shell command touched from its text alone.
 * Anything found this way is reported as inferred, never verified.
 */
export function inferFileOps(command: string, cwd: string | null = null): ShellFileOp[] {
  const ops = new Map<string, ShellFileOp>()
  for (const step of walk(command, cwd)) {
    const add = (path: string | undefined, kind: FileChangeKind, content: string | null = null) => {
      // An app is a folder, not a file someone wrote.
      if (path && usable(path) && !/\.app$/.test(path)) ops.set(at(path, step.cwd), { path: at(path, step.cwd), kind, content })
    }
    const tokens = words(step.text)
    const head = tokens[0]
    const args = tokens.slice(1).filter((t) => !t.startsWith('-') && !/^\d?>/.test(t))
    const write = output(step.text)
    if (head === 'cat' && step.input && write) {
      add(write.path, write.append ? 'modified' : 'created', step.input.quoted && !write.append ? step.input.body : null)
    } else if (head === 'rm' || (head === 'git' && tokens[1] === 'rm')) {
      for (const path of head === 'git' ? args.slice(1) : args) if (/\.[A-Za-z0-9]+$/.test(path)) add(path, 'deleted')
    } else if ((head === 'mv' || (head === 'git' && tokens[1] === 'mv')) && args.length >= 2) {
      const [from, to] = args.slice(-2) as [string, string]
      if (/\.[A-Za-z0-9]+$/.test(from)) {
        add(from, 'deleted')
        add(/\.[A-Za-z0-9]+$/.test(to) ? to : `${to.replace(/\/$/, '')}/${from.split('/').at(-1)}`, 'created')
      }
    } else if (head === 'touch') {
      for (const path of args) add(path, 'created')
    } else if (head === 'sed' && tokens.some((t) => /^-[a-zA-Z]*i/.test(t))) {
      const path = tokens.at(-1)
      if (path && /\.[A-Za-z0-9]+$/.test(path) && !/^s([/|#]).*\1/.test(path)) add(path, 'modified')
    }
    if (write && /^(?:echo|printf|tee|jq|node|python3?|curl)$/.test(head ?? '') && /\.[A-Za-z0-9]+$/.test(write.path) && !ops.has(at(write.path, step.cwd))) add(write.path, write.append ? 'modified' : 'created')
  }
  return [...ops.values()]
}

/** Scripts that save files, in the languages Claude usually writes them in. */
const SAVES = /\bopen\([^)\n]*,\s*(?:mode=)?['"][wax]b?\+?['"]|\.write_(?:text|bytes)\(|\b(?:write|append)File(?:Sync)?\(|\b(?:rm|rename|copyFile|cp|unlink)Sync\(|\bshutil\.|\bos\.(?:remove|rename|replace)\(/
const PATHS = /(['"`])((?:~|\.{1,2})?\/?[\w@.$-]+(?:\/[\w@.$ -]+)*\/?)\1/g

/**
 * True when a command left something behind outside a temporary folder: saved or moved a file,
 * installed, committed or deployed. Looking things up, tests, builds and throwaway scripts do not count.
 */
export function hasLastingEffect(command: string, cwd: string | null): boolean {
  return walk(command, cwd).some(({ text, cwd: here, input }) => {
    // Claude's own notes and settings are not part of the project either.
    const keeps = (path: string) => !isTemporaryPath(`${at(path, here)}/`) && !/[\\/]\.claude[\\/]/.test(`${at(path, here)}/`)
    const tokens = words(text)
    const head = tokens[0] ?? ''
    const args = tokens.slice(1).filter((t) => !t.startsWith('-') && !/^\d?>/.test(t))
    const write = output(text)
    if (write && keeps(write.path)) return true
    if (/^(?:python3?|node|bun|deno|ruby|perl|osascript|tsx)$/.test(head)) {
      const script = input?.body ?? (tokens.some((t) => /^-(?:c|e)$/.test(t)) ? text : '')
      if (/^perl$/.test(head) && tokens.some((t) => /^-\w*i/.test(t))) return args.slice(1).some(keeps)
      if (!SAVES.test(script)) return false
      const named = [...script.matchAll(PATHS)].map((m) => m[2]!).filter((p) => p.includes('/') || /\.[a-z]\w{0,4}$/i.test(p))
      return named.length ? named.some(keeps) : keeps('.')
    }
    if (/^(?:mv|rm|touch|tee|chmod)$/.test(head)) return args.some(keeps)
    if (/^(?:cp|ditto|rsync|ln|install)$/.test(head)) return args.length > 1 && keeps(args.at(-1)!)
    if (head === 'sed' && tokens.some((t) => /^-[a-zA-Z]*i/.test(t))) return keeps(args.at(-1) ?? '.')
    if (/^(?:unzip|tar)$/.test(head)) return !/(?:^|\s)-?[a-z]*[tl][a-z]*\s/.test(text.slice(head.length, head.length + 6)) && keeps('.')
    if (/^defaults (?:write|delete)\b|\s--(?:write|fix)\b/.test(text)) return keeps('.')
    if (/^(?:sqlite3|psql|mysql)$/.test(head)) return /\b(?:insert into|update \w+ set|delete from|alter table|create table|drop table)\b/i.test(`${text} ${input?.body ?? ''}`) && args.every(keeps)
    // "cat vercel.json" names a tool without running it.
    if (ROUTINE_HEAD.test(head) || ROUTINE_FULL.test(text)) return false
    const kind = classifyCommand(text)
    if (kind === 'deploy') return true
    if (kind === 'install') return /^(?:brew|gem|apt|apt-get)\b|\s(?:-g|--global)\b/.test(text) || keeps('.')
    return kind === 'git' && keeps('.')
  })
}

/** Files that only exist to help Claude work, such as scratchpads. */
export function isTemporaryPath(path: string): boolean {
  return /^(?:\/private)?\/(?:tmp|var\/folders)\//.test(path) || /\/scratchpad\//.test(path) || /[\\/]AppData[\\/]Local[\\/]Temp[\\/]/i.test(path)
}
