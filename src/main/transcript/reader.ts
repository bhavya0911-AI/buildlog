import { closeSync, openSync, readSync } from 'node:fs'
import { createHash } from 'node:crypto'

const CHUNK = 512 * 1024
const NEWLINE = 0x0a

/** Bulky bookkeeping records Buildlog has no use for. Skipping them unparsed keeps large imports fast. */
const IGNORED = ['api-request-blob', 'api-request', 'api-request-shape', 'api-request-route', 'data-flow-records', 'atis-latch', 'bridge-session', 'queue-operation', 'cost-state', 'session-owner', 'tools-used', 'mode', 'progress'].map((t) => Buffer.from(`{"type":"${t}"`))

/** Every line of a file as bytes, and where the next one starts. A large file is never in memory as a whole. */
function* bytes(path: string, start = 0): Generator<{ line: Buffer; next: number; complete: boolean }> {
  const fd = openSync(path, 'r')
  try {
    // One buffer for the whole file. Whatever outlives a read is copied out of it.
    const buffer = Buffer.allocUnsafe(CHUNK)
    let position = start
    let carry: Buffer[] = []
    for (;;) {
      const read = readSync(fd, buffer, 0, CHUNK, position)
      if (read === 0) break
      let from = 0
      for (let at = buffer.indexOf(NEWLINE); at !== -1 && at < read; at = buffer.indexOf(NEWLINE, from)) {
        const piece = buffer.subarray(from, at)
        from = at + 1
        yield { line: carry.length ? Buffer.concat([...carry, piece]) : piece, next: position + from, complete: true }
        carry = []
      }
      if (from < read) carry.push(Buffer.from(buffer.subarray(from, read)))
      position += read
    }
    if (carry.length) yield { line: Buffer.concat(carry), next: position, complete: false }
  } finally {
    closeSync(fd)
  }
}

/** A text file, one line at a time. */
export function* readLines(path: string): Generator<string> {
  for (const { line } of bytes(path)) yield line.toString('utf8')
}

/**
 * Feeds complete JSONL records from `start` onwards, and says where the next read should begin. Splits on newline
 * bytes only: JSON strings may legally contain U+2028 and U+2029, which Node's readline treats as line breaks.
 */
export function readRecords(path: string, start: number, onRecord: (record: Record<string, any>) => void, onBad: () => void): { offset: number } {
  let offset = start
  for (const { line, next, complete } of bytes(path, start)) {
    // The last record may still be mid-write. Only take it if it is already valid JSON.
    if (!complete && line.at(-1) !== 0x7d) break
    let end = line.length
    while (end > 0 && (line[end - 1] === 0x0d || line[end - 1] === 0x20 || line[end - 1] === 0)) end--
    if (end > 0 && !IGNORED.some((prefix) => end > prefix.length && line.subarray(0, prefix.length).equals(prefix))) {
      let record: unknown
      try {
        record = JSON.parse(line.toString('utf8', 0, end))
      } catch {
        if (!complete) break
        onBad()
      }
      if (record && typeof record === 'object') onRecord(record as Record<string, any>)
    }
    offset = next
  }
  return { offset }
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
