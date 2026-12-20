import { host } from './host'

/** The few parts of Node's Buffer that reading transcripts needs. */
export class Buffer extends Uint8Array {
  static alloc(size: number) { return new Buffer(size) }
  static allocUnsafe(size: number) { return new Buffer(size) }
  static override from(source: any): Buffer {
    if (typeof source !== 'string') {
      const copy = new Buffer(source.length)
      copy.set(source)
      return copy
    }
    const bytes = new Buffer(host.byteLength(source))
    host.encodeInto(source, bytes)
    return bytes
  }
  static concat(parts: Uint8Array[]): Buffer {
    const all = new Buffer(parts.reduce((n, p) => n + p.length, 0))
    let at = 0
    for (const part of parts) {
      all.set(part, at)
      at += part.length
    }
    return all
  }
  equals(other: Uint8Array): boolean {
    if (other.length !== this.length) return false
    for (let i = 0; i < other.length; i++) if (this[i] !== other[i]) return false
    return true
  }
  override toString(_encoding?: string, from = 0, to = this.length): string { return host.decode(this, from, to) }
}
