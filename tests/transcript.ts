import { appendFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

type Json = Record<string, any>

/** Writes transcripts in the shape Claude Code 2.1 uses, one JSON record per line. */
export class FakeTranscript {
  records: Json[] = []
  private n = 0
  private clock: number

  constructor(readonly sessionId = 'aaaaaaaa-0000-4000-8000-000000000001', readonly cwd = '/work/shop', start = '2026-03-02T09:00:00Z') {
    this.clock = Date.parse(start)
  }

  private add(record: Json, seconds = 5): string {
    this.clock += seconds * 1000
    const uuid = `${this.sessionId.slice(0, 8)}-uuid-${++this.n}`
    this.records.push({ uuid, timestamp: new Date(this.clock).toISOString(), sessionId: this.sessionId, cwd: this.cwd, version: '2.1.332', ...record })
    return uuid
  }

  wait(seconds: number): this {
    this.clock += seconds * 1000
    return this
  }

  raw(record: Json): this {
    this.add(record)
    return this
  }

  title(customTitle: string): this {
    this.records.push({ type: 'custom-title', customTitle, sessionId: this.sessionId })
    return this
  }

  ask(text: string, extra: Json = {}): string {
    return this.add({ type: 'user', message: { role: 'user', content: text }, origin: { kind: 'human' }, ...extra })
  }

  queue(text: string): string {
    return this.add({ type: 'attachment', attachment: { type: 'queued_command', prompt: text, origin: { kind: 'human' }, commandMode: 'prompt' } })
  }

  say(text: string, stop: string | null = 'end_turn'): this {
    this.add({ type: 'assistant', message: { id: `msg-${this.n + 1}`, role: 'assistant', content: [{ type: 'text', text }], stop_reason: stop } })
    return this
  }

  call(name: string, input: Json, result: { output?: string; error?: boolean; data?: Json } | null = {}): string {
    const id = `toolu_${this.sessionId.slice(0, 4)}_${this.n + 1}`
    this.add({ type: 'assistant', message: { id: `msg-${this.n + 1}`, role: 'assistant', content: [{ type: 'tool_use', id, name, input }], stop_reason: 'tool_use' } })
    if (result) this.add({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: result.output ?? '', is_error: result.error ?? false }] }, toolUseResult: result.data ?? result.output ?? '' })
    return id
  }

  bash(command: string, stdout = '', options: { error?: boolean; description?: string } = {}): string {
    return this.call('Bash', { command, ...(options.description && { description: options.description }) }, { output: stdout, error: options.error, data: options.error ? (`Error: ${stdout}` as any) : { stdout, stderr: '', interrupted: false } })
  }

  write(path: string, content: string): string {
    return this.call('Write', { file_path: path, content }, { output: 'File created', data: { type: 'create', filePath: path, content, structuredPatch: [], originalFile: null } })
  }

  edit(path: string, before: string, after: string): string {
    return this.call('Edit', { file_path: path, old_string: before, new_string: after }, {
      output: 'File updated',
      data: { filePath: path, oldString: before, newString: after, originalFile: before, structuredPatch: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: [`-${before}`, `+${after}`] }] },
    })
  }

  /** One reply from Claude. Claude Code saves it as several records, all with the same id and token count. */
  reply(id: string, usage: { read?: number; cached?: number; written?: number }, extra: Json = {}, model = 'claude-opus-5-5'): this {
    const message = { id, role: 'assistant', model, stop_reason: 'end_turn', usage: { input_tokens: 2, cache_creation_input_tokens: (usage.read ?? 2) - 2, cache_read_input_tokens: usage.cached ?? 0, output_tokens: usage.written ?? 0 } }
    this.add({ type: 'assistant', message: { ...message, content: [{ type: 'thinking', thinking: '' }] }, ...extra })
    this.add({ type: 'assistant', message: { ...message, content: [{ type: 'text', text: `Reply ${id}` }] }, ...extra })
    return this
  }

  text(records = this.records): string {
    return records.map((r) => JSON.stringify(r)).join('\n') + '\n'
  }

  /** Puts the transcript where Claude Code would keep it, and returns its path. */
  save(root: string): string {
    const path = join(root, 'projects', this.cwd.replace(/[^A-Za-z0-9]/g, '-'), `${this.sessionId}.jsonl`)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, this.text())
    return path
  }
}

export const tempDir = () => mkdtempSync(join(tmpdir(), 'buildlog-test-'))
export const append = (path: string, records: Json[]) => appendFileSync(path, records.map((r) => JSON.stringify(r)).join('\n') + '\n')

/** A small but complete project history: a feature, a failed build that gets fixed, a UI change and a question. */
export function shopSession(): FakeTranscript {
  const t = new FakeTranscript()
  t.title('Shop checkout')
  t.ask('Add a checkout page with a coupon field')
  t.write('/work/shop/src/Checkout.tsx', "export const Checkout = () => <form>\n  <input name=\"coupon\" />\n</form>\n")
  t.bash('npm run build', 'src/Checkout.tsx(2,3): error TS2322: Type is wrong\nFound 1 error.', { error: true, description: 'Build the app' })
  t.edit('/work/shop/src/Checkout.tsx', '<input name="coupon" />', '<input name="coupon" type="text" />')
  t.bash('npm run build', '✓ built in 812ms', { description: 'Build the app' })
  t.say('The checkout page is built, with a coupon field.\n\n- Added a checkout page at `/checkout`\n- Fixed a type error that broke the build\n- Kept the form uncontrolled instead of adding a form library\n- `src/Checkout.tsx`: the new page and its form')
  t.wait(3_600)
  t.ask('The total is wrong when a coupon is applied twice, fix it')
  t.write('/work/shop/src/coupon.ts', 'export const applied = new Set<string>()\n')
  t.bash('npx vitest run', ' Tests  4 passed (4)', { description: 'Run the tests' })
  t.say('A coupon can no longer be applied twice. Applied codes are remembered, so a second try is ignored. All 4 tests pass.')
  t.wait(90_000)
  t.ask('Make the pay button green and rounder')
  t.edit('/work/shop/src/styles.css', '.pay { background: gray; }', '.pay { background: green; border-radius: 12px; }')
  t.say('The pay button is now green with 12px corners.')
  t.ask('Which payment providers could we use later?')
  t.say('Stripe and Adyen both fit. Nothing was changed.')
  return t
}
