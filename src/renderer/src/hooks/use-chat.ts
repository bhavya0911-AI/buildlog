import { useEffect, useState, useSyncExternalStore } from 'react'
import { chatState, type ChatEvent, type ChatOptions, type ChatSnapshot, type Elsewhere } from '@shared/chat'
import { whileVisible } from '@/lib/visible'

const api = window.buildlog
const chats = new Map<string, ChatSnapshot>()
const listeners = new Set<() => void>()
/** Chats on screen. They stay as they are when the app lets go of them, until you look at something else. */
const open = new Map<string, number>()
const letGo = new Set<string>()
/** The mode and model of chats that were let go, so the next message does not go out under another chat's. */
const kept = new Map<string, ChatOptions>()
let version = 0
let ready = false
const early: ChatEvent[] = []

const bump = () => {
  version++
  for (const listener of listeners) listener()
}

function apply(event: ChatEvent): void {
  if (event.type === 'chat') {
    letGo.delete(event.chat.sessionId)
    kept.delete(event.chat.sessionId)
    chats.set(event.chat.sessionId, { ...event.chat, turns: chats.get(event.chat.sessionId)?.turns ?? [] })
    return
  }
  if (event.type === 'gone') {
    const known = chats.get(event.sessionId)
    if (event.saved && known) kept.set(event.sessionId, known.options)
    else kept.delete(event.sessionId)
    if (event.saved && open.has(event.sessionId)) letGo.add(event.sessionId)
    else {
      letGo.delete(event.sessionId)
      chats.delete(event.sessionId)
    }
    return
  }
  const chat = chats.get(event.sessionId)
  if (!chat) return
  if (event.type === 'turn') {
    chats.set(chat.sessionId, { ...chat, turns: [...chat.turns.filter((t) => t.id !== event.turn.id), event.turn] })
    return
  }
  const turns = chat.turns.map((turn) => {
    if (turn.id !== event.turnId) return turn
    if (event.type === 'status') return { ...turn, status: event.status }
    if (event.type === 'drop') return { ...turn, blocks: turn.blocks.filter((b) => b.id !== event.blockId) }
    const at = turn.blocks.findIndex((b) => b.id === event.block.id)
    return { ...turn, blocks: at === -1 ? [...turn.blocks, event.block] : turn.blocks.map((b, i) => (i === at ? event.block : b)) }
  })
  chats.set(chat.sessionId, { ...chat, turns })
}

// Kept outside React, so a chat carries on while you look at something else.
api.onChatEvent((event) => {
  if (!ready) return void early.push(event)
  apply(event)
  bump()
})
void api.listChats().then((list) => {
  for (const chat of list) chats.set(chat.sessionId, chat)
  ready = true
  for (const event of early.splice(0)) apply(event)
  bump()
})

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

export function useChatVersion(): number {
  return useSyncExternalStore(subscribe, () => version)
}

export function useChat(sessionId: string): ChatSnapshot | undefined {
  return useSyncExternalStore(subscribe, () => chats.get(sessionId))
}

/** For the page that shows a chat. */
export function useOpenChat(sessionId: string): { chat: ChatSnapshot | undefined; options: ChatOptions | undefined } {
  useEffect(() => {
    open.set(sessionId, (open.get(sessionId) ?? 0) + 1)
    return () => {
      const left = open.get(sessionId)! - 1
      if (left) return void open.set(sessionId, left)
      open.delete(sessionId)
      if (letGo.delete(sessionId)) {
        chats.delete(sessionId)
        bump()
      }
    }
  }, [sessionId])
  const chat = useChat(sessionId)
  const options = useSyncExternalStore(subscribe, () => kept.get(sessionId))
  return { chat, options: options ?? chat?.options }
}

/** A chat that was let go has nobody else to remember its new mode or model. */
export function keepOptions(sessionId: string, options: ChatOptions): void {
  if (!kept.has(sessionId)) return
  kept.set(sessionId, options)
  bump()
}

/** For the sidebar: is Claude working here, or waiting for you? */
export function useChatState(sessionId: string): 'working' | 'waiting' | null {
  return useSyncExternalStore(subscribe, () => chatState(chats.get(sessionId)?.turns))
}

/** Checks now and then whether another app has the session open, and again when you come back to the window. */
export function useElsewhere(sessionId: string, updatedAt: number): Elsewhere {
  const [state, setState] = useState<{ id: string; value: Elsewhere }>({ id: sessionId, value: null })
  useEffect(() => {
    let stopped = false
    const check = () => void api.chatElsewhere(sessionId).then((value) => !stopped && setState({ id: sessionId, value }), () => {})
    check()
    const timer = whileVisible(check, 5_000)
    window.addEventListener('focus', check)
    return () => {
      stopped = true
      timer()
      window.removeEventListener('focus', check)
    }
  }, [sessionId, updatedAt])
  return state.id === sessionId ? state.value : null
}
