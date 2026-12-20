/** Like setInterval, but only while the window can be seen. Coming back to it runs a missed turn at once. */
export function whileVisible(run: () => void, ms: number): () => void {
  let last = Date.now()
  const turn = () => {
    if (document.hidden) return
    last = Date.now()
    run()
  }
  const timer = setInterval(turn, ms)
  const back = () => {
    if (!document.hidden && Date.now() - last >= ms) turn()
  }
  document.addEventListener('visibilitychange', back)
  return () => {
    clearInterval(timer)
    document.removeEventListener('visibilitychange', back)
  }
}
