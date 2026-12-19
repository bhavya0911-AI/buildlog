import { closeSync, openSync, readSync, statSync } from 'node:fs'
import { basename, dirname } from 'node:path'

const FIRST_PART = 4 * 1024 * 1024

/** Claude Code names a project's folder after the path, with everything but letters and digits made a dash. */
export const folderName = (cwd: string) => cwd.replace(/[^A-Za-z0-9]/g, '-')

/**
 * The folder a session was started in. Claude Code looks for a session to continue under that folder, so it has to be
 * this one, not the project it is filed under (a worktree, for example, is filed under its project).
 */
export function sessionCwd(transcript: string): string | null {
  let text: string
  try {
    const size = statSync(transcript).size
    const fd = openSync(transcript, 'r')
    try {
      const buffer = Buffer.alloc(Math.min(size, FIRST_PART))
      readSync(fd, buffer, 0, buffer.length, 0)
      text = buffer.toString('utf8')
    } finally {
      closeSync(fd)
    }
  } catch {
    return null
  }
  const folder = basename(dirname(transcript))
  let first: string | null = null
  for (const line of text.split('\n')) {
    if (!line.includes('"cwd"')) continue
    try {
      const cwd = JSON.parse(line).cwd
      if (typeof cwd !== 'string') continue
      if (folderName(cwd) === folder) return cwd
      first ??= cwd
    } catch { /* the last line may be cut off */ }
  }
  return first
}
