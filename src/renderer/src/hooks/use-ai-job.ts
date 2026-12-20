import { useCallback, useSyncExternalStore } from 'react'
import type { StoryProgress } from '@shared/types'

export type JobState =
  | { phase: 'idle'; runs: number }
  | { phase: 'running'; runs: number; jobId: string; message: string; text: string; input: string; startedAt: number; progress: StoryProgress | null }
  | { phase: 'error'; runs: number; message: string; input: string }

const IDLE: JobState = { phase: 'idle', runs: 0 }
const jobs = new Map<string, JobState>()
const listeners = new Set<() => void>()
const endListeners = new Set<(key: string, phase: 'done' | 'error') => void>()

function put(key: string, state: JobState): void {
  jobs.set(key, state)
  for (const listener of listeners) listener()
}

// Kept outside React so a run survives switching tabs or sessions.
window.buildlog.onAiEvent((event) => {
  for (const [key, state] of jobs) {
    if (state.phase !== 'running' || state.jobId !== event.jobId) continue
    if (event.type === 'status') put(key, { ...state, message: event.message })
    else if (event.type === 'text') put(key, { ...state, text: state.text + event.text })
    else if (event.type === 'progress') put(key, { ...state, progress: event.progress })
    else if (event.type === 'error') put(key, { phase: 'error', runs: state.runs, message: event.message, input: state.input })
    else put(key, { phase: 'idle', runs: state.runs + 1 })
    if (event.type === 'done' || event.type === 'error') for (const listener of endListeners) listener(key, event.type)
  }
})

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

/** Called when any run finishes or fails, wherever the person is in the app by then. */
export function onJobEnd(listener: (key: string, phase: 'done' | 'error') => void): () => void {
  endListeners.add(listener)
  return () => void endListeners.delete(listener)
}

/** Stops a run that has lost its subject. */
export function stopJob(key: string): void {
  const now = jobs.get(key)
  if (now?.phase === 'running') void window.buildlog.cancelAi(now.jobId)
}

/** Errors from behind the page can arrive wrapped in the words of whatever carried them. */
export const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')

/** One Claude run per key. `runs` goes up each time one ends, which is the cue to reload its result. */
export function useAiJob(key: string) {
  const state = useSyncExternalStore(subscribe, () => jobs.get(key) ?? IDLE)
  const start = useCallback(
    async (message: string, input: string, run: (jobId: string) => Promise<void>) => {
      const before = jobs.get(key) ?? IDLE
      if (before.phase === 'running') return
      const jobId = crypto.randomUUID()
      put(key, { phase: 'running', runs: before.runs, jobId, message, text: '', input, startedAt: Date.now(), progress: null })
      try {
        await run(jobId)
      } catch (error) {
        put(key, { phase: 'error', runs: before.runs, input, message: errorText(error) })
      }
    },
    [key],
  )
  const cancel = useCallback(() => stopJob(key), [key])
  const reset = useCallback(() => put(key, { phase: 'idle', runs: jobs.get(key)?.runs ?? 0 }), [key])
  return { state, start, cancel, reset }
}
