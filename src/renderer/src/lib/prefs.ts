/** How this window is set up, such as panel widths. Kept in Buildlog's database, and here from the first frame. */
const prefs = new Map(Object.entries(window.buildlog.prefs))
let timer: ReturnType<typeof setTimeout> | undefined

const save = () => {
  if (timer === undefined) return
  clearTimeout(timer)
  timer = undefined
  void window.buildlog.savePrefs(Object.fromEntries(prefs)).catch(() => {})
}
window.addEventListener('beforeunload', save)

export const getPref = (key: string): string | null => prefs.get(key) ?? null
export function setPref(key: string, value: string | null): void {
  if (getPref(key) === value) return
  if (value === null) prefs.delete(key)
  else prefs.set(key, value)
  // A panel being dragged changes many times a second.
  clearTimeout(timer)
  timer = setTimeout(save, 300)
}
