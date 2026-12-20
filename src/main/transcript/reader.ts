import { closeSync, openSync, readSync } from 'node:fs'
import { createHash } from 'node:crypto'

const CHUNK = 512 * 1024
const NEWLINE = 0x0a

/** Bulky bookkeeping records Buildlog has no use for. Skipping them unparsed keeps large imports fast. */
const IGNORED = ['api-request-blob', 'api-request', 'api-request-shape', 'api-request-route', 'data-flow-records', 'atis-latch', 'bridge-session', 'queue-operation', 'cost-state', 'session-owner', 'tools-used', 'mode', 'progress'].map((t) => Buffer.from(`{"type":"${t}"`))

export interface ReadResult {
  /** Where the next read should begin: just after the last complete record. */
  offset: number
}

/**
 * Feeds complete JSONL records from `start` onwards. Splits on newline bytes only: JSON strings
 * may legally contain U+2028 and U+2029, which Node's readline treats as line breaks.
 */
export function readRecords(path: string, start: number, onRecord: (record: Record<string, any>) => void, onBad: () => void): ReadResult {
  const fd = openSync(path, 'r')
  try {
    let position = start
    let offset = start
    let carry: Buffer[] = []
    const take = (line: Buffer, complete: boolean): boolean => {
      let end = line.length
      while (end > 0 && (line[end - 1] === 0x0d || line[end - 1] === 0x20 || line[end - 1] === 0)) end--
      if (end === 0) return complete
      for (const prefix of IGNORED) if (end > prefix.length && line.subarray(0, prefix.length).equals(prefix)) return complete || line[end - 1] === 0x7d
      let record: unknown
      try {
        record = JSON.parse(line.toString('utf8', 0, end))
      } catch {
        if (complete) onBad()
        return complete
      }
      if (record && typeof record === 'object') onRecord(record as Record<string, any>)
      return true
    }
    // One buffer for the whole file. Whatever outlives a read is copied out of it.
    const buffer = Buffer.allocUnsafe(CHUNK)
    for (;;) {
      const read = readSync(fd, buffer, 0, CHUNK, position)
      if (read === 0) break
      position += read
      let from = 0
      for (let at = buffer.indexOf(NEWLINE); at !== -1 && at < read; at = buffer.indexOf(NEWLINE, from)) {
        const piece = buffer.subarray(from, at)
        take(carry.length ? Buffer.concat([...carry, piece]) : piece, true)
        carry = []
        from = at + 1
        offset = position - read + from
      }
      if (from < read) carry.push(Buffer.from(buffer.subarray(from, read)))
    }
    // The last record may still be mid-write. Only take it if it is already valid JSON.
    if (carry.length) {
      const tail = Buffer.concat(carry)
      if (tail.at(-1) === 0x7d && take(tail, false)) offset = position
    }
    return { offset }
  } finally {
    closeSync(fd)
  }
}

/** A text file, one line at a time, so a large one is never in memory as a whole. */
export function* readLines(path: string): Generator<string> {
  const fd = openSync(path, 'r')
  try {
    const buffer = Buffer.allocUnsafe(CHUNK)
    let position = 0
    let carry: Buffer[] = []
    for (;;) {
      const read = readSync(fd, buffer, 0, CHUNK, position)
      if (read === 0) break
      position += read
      let from = 0
      for (let at = buffer.indexOf(NEWLINE); at !== -1 && at < read; at = buffer.indexOf(NEWLINE, from)) {
        yield carry.length ? Buffer.concat([...carry, buffer.subarray(from, at)]).toString('utf8') : buffer.toString('utf8', from, at)
        carry = []
        from = at + 1
      }
      if (from < read) carry.push(Buffer.from(buffer.subarray(from, read)))
    }
    if (carry.length) yield Buffer.concat(carry).toString('utf8')
  } finally {
    closeSync(fd)
  }
}

/** Identifies a transcript by how it begins, so a rewritten file is not mistaken for an appended one. */
export function fingerprint(path: string, size: number): string {
  const length = Math.min(size, 512)
  const buffer = Buffer.alloc(length)
  const fd = openSync(path, 'r')
  try {
    readSync(fd, buffer, 0, length, 0)
  } finally {
    closeSync(fd)
  }
  return `${length}:${createHash('sha1').update(buffer).digest('hex')}`
}
