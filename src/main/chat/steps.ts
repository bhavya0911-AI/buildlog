import type { ChatStep } from '@shared/chat'
import { describeTool, editChange, resultText, shorten, trimOutput } from '../transcript/parser'

type Json = Record<string, any>

/** Claude's own bookkeeping. It shows up elsewhere in the chat, or not at all. */
const QUIET = new Set(['AskUserQuestion', 'ExitPlanMode', 'EnterPlanMode', 'ToolSearch', 'TodoWrite', 'TaskCreate', 'TaskUpdate', 'TaskList', 'TaskGet', 'TaskOutput', 'TaskStop', 'Monitor'])

/** Plans are written to Claude Code's own folder. The plan itself is shown instead. */
const planFile = (path: unknown) => typeof path === 'string' && /[\\/]\.claude[\\/]plans[\\/]/.test(path)

export const isQuiet = (name: string, input: Json): boolean => QUIET.has(name) || /(?:^|__)(?:wrap_up|update_plan)$/.test(name) || (name === 'Write' && planFile(input.file_path))

/** Paths inside the project are shown from the project's folder. */
export function shortPath(path: string, cwd: string): string {
  const base = cwd.replace(/[\\/]+$/, '')
  return path.startsWith(`${base}/`) || path.startsWith(`${base}\\`) ? path.slice(base.length + 1) : path
}

const firstLine = (text: string) => {
  const lines = text.trim().split('\n')
  return lines.length > 1 ? `${lines[0]} …` : (lines[0] ?? '')
}

/** What a tool call looks like while it runs. */
export function stepFor(name: string, input: Json, cwd: string): ChatStep {
  const base = { status: 'running' as const, patch: null, additions: null, deletions: null, output: null }
  const file = typeof (input.file_path ?? input.notebook_path) === 'string' ? shortPath(input.file_path ?? input.notebook_path, cwd) : ''
  switch (name) {
    case 'Bash':
    case 'PowerShell':
      return { ...base, kind: 'run', label: 'Ran', detail: firstLine(shorten(String(input.command ?? ''))), code: true }
    case 'Read':
      return { ...base, kind: 'read', label: 'Read', detail: file, code: true }
    case 'Write':
      return { ...base, kind: 'edit', label: 'Wrote', detail: file, code: true }
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
      return { ...base, kind: 'edit', label: 'Edited', detail: file, code: true }
    case 'Glob':
    case 'Grep':
      return { ...base, kind: 'search', label: 'Searched for', detail: String(input.pattern ?? ''), code: true }
    case 'WebFetch':
      return { ...base, kind: 'web', label: 'Read', detail: String(input.url ?? 'a web page'), code: false }
    case 'WebSearch':
      return { ...base, kind: 'web', label: 'Searched the web for', detail: String(input.query ?? ''), code: false }
    case 'Agent':
    case 'Task':
      return { ...base, kind: 'agent', label: 'Asked an agent to', detail: String(input.description ?? 'help'), code: false }
    default: {
      const { title } = describeTool(name, input)
      return { ...base, kind: 'tool', label: 'Used', detail: title, code: false }
    }
  }
}

/** The same step once its result is in. */
export function finishStep(step: ChatStep, name: string, input: Json, block: Json, result: Json | undefined, cwd: string): ChatStep {
  const output = resultText(block.content)
  const denied = /^(?:The user doesn't want to proceed|The user said no|Permission (?:for|to) .{0,80}(?:denied|rejected))/.test(output)
  const status = denied ? 'denied' : block.is_error ? 'error' : 'done'
  if (status !== 'done') return { ...step, status, output: denied ? null : trimOutput(output) || null }
  if (step.kind === 'run') {
    const body = typeof result?.stdout === 'string' ? [result.stdout, result.stderr].filter(Boolean).join('\n') : output
    return { ...step, status, output: trimOutput(body) || null }
  }
  if (step.kind === 'edit') {
    const change = editChange({ name, input }, result)
    const label = name === 'Write' ? (change?.kind === 'created' || result?.type === 'create' ? 'Created' : 'Edited') : step.label
    const file = typeof result?.filePath === 'string' ? shortPath(result.filePath, cwd) : step.detail
    return { ...step, status, label, detail: file, patch: change?.patch ?? null, additions: change?.additions ?? null, deletions: change?.deletions ?? null }
  }
  if (step.kind === 'agent' || step.kind === 'tool' || step.kind === 'web') return { ...step, status, output: trimOutput(output) || null }
  return { ...step, status }
}
