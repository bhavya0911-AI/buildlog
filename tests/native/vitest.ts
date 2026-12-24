/** The part of Vitest these tests use, for running them in JavaScriptCore. Vitest itself needs Node. */
import { host } from '../../src/runtime/host'

// The plan editor is page code, where the browser has this.
;(globalThis as any).crypto = { randomUUID: () => host.uuid() }

type Run = () => unknown
interface Suite { name: string; before: Run[]; after: Run[]; parent: Suite | null }
const tests: { name: string; suite: Suite; run: Run; ms: number }[] = []
let suite: Suite = { name: '', before: [], after: [], parent: null }

export const beforeEach = (run: Run) => void suite.before.push(run)
export const afterEach = (run: Run) => void suite.after.push(run)
export const it = (name: string, run: Run, ms = 20_000) => void tests.push({ name, suite, run, ms })
export function describe(name: string, run: () => void) {
  const parent = suite
  suite = { name, before: [], after: [], parent }
  run()
  suite = parent
}
/** Wraps each test file, so one file's hooks stay out of the next. */
export const file = describe

/* ------------------------------------------------------------------ comparing */

const matcher = Symbol('matcher')
type Matcher = { [matcher]: (value: unknown) => boolean }
const show = (value: unknown) => {
  try {
    return (typeof value === 'string' ? value : JSON.stringify(value, (_k, v) => (v instanceof Set || v instanceof Map ? [...v] : v)) ?? String(value)).slice(0, 1_500)
  } catch {
    return String(value)
  }
}

function same(a: any, b: any, partial = false): boolean {
  if (b && typeof b === 'object' && matcher in b) return (b as Matcher)[matcher](a)
  if (Object.is(a, b)) return true
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  if (Array.isArray(a)) return a.length === b.length && a.every((v, i) => same(v, b[i], partial))
  if (a instanceof Date && b instanceof Date) return +a === +b
  if (a instanceof Set && b instanceof Set) return a.size === b.size && [...a].every((v) => b.has(v) || [...b].some((w) => same(v, w)))
  if (a instanceof Map && b instanceof Map) return a.size === b.size && [...a].every(([k, v]) => b.has(k) && same(v, b.get(k)))
  // As in toEqual, a key that is undefined is the same as one that is missing.
  const keys = new Set([...(partial ? [] : Object.keys(a)), ...Object.keys(b)])
  return [...keys].every((key) => (partial ? key in a && same(a[key], b[key], true) : same(a[key], b[key])))
}

const thrown = (error: unknown, want: unknown) => {
  const message = error instanceof Error ? error.message : String(error)
  return want === undefined || (want instanceof RegExp ? want.test(message) : typeof want === 'string' ? message.includes(want) : false)
}

function checks(value: any, not: boolean): any {
  const check = (name: string, ok: boolean, want?: unknown) => {
    if (ok === not) throw new Error(`expected ${show(value)} ${not ? 'not ' : ''}${name} ${want === undefined ? '' : show(want)}`)
  }
  return {
    toBe: (want: unknown) => check('to be', Object.is(value, want), want),
    toEqual: (want: unknown) => check('to equal', same(value, want), want),
    toMatchObject: (want: unknown) => check('to match', same(value, want, true), want),
    toBeNull: () => check('to be null', value === null),
    toBeUndefined: () => check('to be undefined', value === undefined),
    toBeCloseTo: (want: number, digits = 2) => check('to be close to', Math.abs(value - want) < 10 ** -digits / 2, want),
    toBeGreaterThan: (want: number) => check('to be more than', value > want, want),
    toBeGreaterThanOrEqual: (want: number) => check('to be at least', value >= want, want),
    toBeLessThan: (want: number) => check('to be less than', value < want, want),
    toBeLessThanOrEqual: (want: number) => check('to be at most', value <= want, want),
    toContain: (want: unknown) => check('to contain', typeof value === 'string' ? value.includes(want as string) : [...value].includes(want), want),
    toContainEqual: (want: unknown) => check('to contain', [...value].some((v) => same(v, want)), want),
    toHaveLength: (want: number) => check('to have length', value.length === want, want),
    toMatch: (want: RegExp | string) => check('to match', typeof want === 'string' ? value.includes(want) : want.test(value), String(want)),
    toThrow: (want?: unknown) => {
      let error: unknown
      let did = false
      try {
        value()
      } catch (e) {
        did = true
        error = e
      }
      check('to throw', did && thrown(error, want), want instanceof RegExp ? String(want) : want)
    },
  }
}

export const expect: any = (value: any) => ({
  ...checks(value, false),
  not: checks(value, true),
  rejects: {
    toThrow: async (want?: unknown) => {
      let error: unknown
      try {
        await value
      } catch (e) {
        error = e
      }
      if (!error || !thrown(error, want)) throw new Error(`expected a rejection with ${String(want)}, not ${String(error)}`)
    },
  },
})
const matches = (test: (value: any) => boolean): Matcher => ({ [matcher]: test })
expect.stringContaining = (part: string) => matches((v) => typeof v === 'string' && v.includes(part))
expect.arrayContaining = (parts: unknown[]) => matches((v) => Array.isArray(v) && parts.every((p) => v.some((w) => same(w, p))))
expect.objectContaining = (part: object) => matches((v) => same(v, part, true))
expect.poll = (get: () => unknown, { timeout = 1_000, interval = 50 } = {}) => ({
  toBe: async (want: unknown) => {
    const end = Date.now() + timeout
    while (!Object.is(await get(), want)) {
      if (Date.now() > end) throw new Error(`timed out waiting for ${show(want)}, last was ${show(await get())}`)
      await new Promise((r) => setTimeout(r, interval))
    }
  },
})

/* ------------------------------------------------------------------ running */

export async function runAll(): Promise<void> {
  let failed = 0
  const started = Date.now()
  for (const test of tests) {
    const chain: Suite[] = []
    const names = [test.name]
    for (let s: Suite | null = test.suite; s; s = s.parent) {
      chain.unshift(s)
      if (s.name) names.unshift(s.name)
    }
    try {
      for (const s of chain) for (const run of s.before) await run()
      await Promise.race([test.run(), new Promise((_, fail) => setTimeout(() => fail(new Error('Timed out')), test.ms))])
    } catch (error) {
      failed++
      host.log(`FAIL ${names.join(' > ')}\n  ${error instanceof Error ? `${error.message}\n${error.stack}` : String(error)}`)
    }
    for (const s of chain.reverse()) for (const run of s.after) await Promise.resolve().then(run).catch((error) => host.log(`after ${names.join(' > ')}: ${String(error)}`))
  }
  host.log(`${tests.length - failed} passed, ${failed} failed (${tests.length}) in ${Date.now() - started} ms`)
  ;(host as any).exit(failed ? 1 : 0)
}
