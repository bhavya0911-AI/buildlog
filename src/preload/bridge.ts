import type { BuildlogApi } from '@shared/types'

/**
 * `window.buildlog`, put on the page by the native window before any of the page's own code runs.
 * Calls go out as text and come back as text: "+" and the answer, or "-" and what went wrong.
 */
interface Port { postMessage(message: [channel: string, args: string]): Promise<string | null> }
const port = (window as any).webkit.messageHandlers.buildlog as Port

const ask = async (channel: string, args: unknown[]): Promise<any> => {
  const answer = await port.postMessage([channel, JSON.stringify(args)])
  if (!answer) return undefined
  if (answer[0] === '-') throw new Error(answer.slice(1))
  return answer.length > 1 ? JSON.parse(answer.slice(1)) : undefined
}

const listeners = new Map<string, Set<(value: any) => void>>()
const listen = (channel: string) => (listener: (value: any) => void) => {
  const set = listeners.get(channel) ?? new Set()
  listeners.set(channel, set.add(listener))
  return () => void set.delete(listener)
}
Object.defineProperty(window, '__buildlog', { value: (channel: string, value: unknown) => {
  for (const listener of [...(listeners.get(channel) ?? [])]) listener(value)
} })

const own: Partial<BuildlogApi> = {
  platform: 'darwin',
  prefs: (window as any).__prefs ?? {},
  // The window waits for what was sent before it closes, so sending is enough.
  savePlanNow: (projectId, doc) => {
    void ask('savePlan', [projectId, doc]).catch(() => {})
    return true
  },
}
/** Every other call goes to the function of that name in src/main/index.ts. `onChanged` hears what is sent as 'changed'. */
const api = new Proxy(own as Record<string, unknown>, {
  get: (known, name: string) => (known[name] ??= /^on[A-Z]/.test(name) ? listen(name[2]!.toLowerCase() + name.slice(3)) : (...args: unknown[]) => ask(name, args)),
  set: () => false,
})
Object.defineProperty(window, 'buildlog', { value: api })

/* ------------------------------------------------------------------ what a Mac window needs from its page */

Object.defineProperty(navigator, 'clipboard', { value: { writeText: (text: string) => ask('copy', [text]) } })

// The window is dragged by its header. index.css marks it, and the controls inside that are not part of it.
const drags = (event: MouseEvent) => event.button === 0 && event.target instanceof Element && getComputedStyle(event.target).getPropertyValue('--window-drag').trim() === 'drag'
window.addEventListener('mousedown', (event) => {
  if (!drags(event)) return
  if (event.detail === 2) void ask('window-zoom', [])
  else if (event.detail === 1) void ask('window-drag', [])
})
// Rows have their own menus. The browser's, with "Reload" in it, has no place here.
window.addEventListener('contextmenu', (event) => event.preventDefault())
