import { useEffect, useState, useSyncExternalStore } from 'react'
import { chatState, type ChatEvent, type ChatSnapshot, type Elsewhere } from '@shared/chat'
import { whileVisible } from '@/lib/visible'

const api = window.buildlog
const chats = new Map<string, ChatSnapshot>()
const listeners = new Set<() => void>()
let version = 0
let ready = false
const early: ChatEvent[] = []

const bump = () => {
  version++
  for (const listener of listeners) listener()
}

function apply(event: ChatEvent): void {
  if (event.type === 'chat') {
    chats.set(event.chat.sessionId, { ...event.chat, turns: chats.get(event.chat.sessionId)?.turns ?? [] })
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
