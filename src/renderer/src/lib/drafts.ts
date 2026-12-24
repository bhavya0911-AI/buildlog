import { useSyncExternalStore } from 'react'
import type { ChatImage } from '@shared/chat'

export interface Draft {
  text: string
  images: ChatImage[]
}

/** Messages not sent yet, by session. Kept outside React, so looking at another tab or session does not lose them. */
const NEW = 'new:'
/** A new session's message belongs to the folder it was written for. */
export const newDraft = (folder: string | null): string => NEW + (folder ?? '')
/** The folder of the newest message for a session that was not started. */
export const draftFolder = (): string | null => [...drafts.keys()].findLast((key) => key.startsWith(NEW))?.slice(NEW.length) || null
const EMPTY: Draft = { text: '', images: [] }
const drafts = new Map<string, Draft>()
const listeners = new Set<() => void>()

export const getDraft = (key: string): Draft => drafts.get(key) ?? EMPTY
export function setDraft(key: string, patch: Partial<Draft> | null): void {
  const next = patch && { ...getDraft(key), ...patch }
  drafts.delete(key)
  if (next && (next.text || next.images.length)) drafts.set(key, next)
  for (const listener of listeners) listener()
}
/** Adds a plan item to what is already written, once. */
export function addToDraft(key: string, text: string): void {
  const now = getDraft(key).text.trimEnd()
  if (!now.includes(text.trim())) setDraft(key, { text: now ? `${now}\n\n${text}` : text })
}
/** Takes a message along to another folder, unless one is waiting there. */
export function moveDraft(from: string, to: string): void {
  const now = getDraft(from)
  const there = getDraft(to)
  if (from === to || there.text || there.images.length) return
  setDraft(from, null)
  setDraft(to, now)
}
/** Puts back what could not be sent, unless something else was written since. */
export function restoreDraft(key: string, draft: Draft): void {
  const now = getDraft(key)
  if (!now.text && !now.images.length) setDraft(key, draft)
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}
export const useDraft = (key: string): Draft => useSyncExternalStore(subscribe, () => getDraft(key))
