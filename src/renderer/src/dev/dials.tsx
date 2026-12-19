/** Development only. Loaded by "npm run dev:dial" and never part of a production build. */
import { useEffect } from 'react'
import { DialRoot, useDialKit } from 'dialkit'
import 'dialkit/styles.css'

export default function Dials() {
  const v = useDialKit('Buildlog', {
    radius: [8, 0, 20],
    accentHue: [252, 0, 360],
    accentChroma: [0.15, 0, 0.25],
    timeColumn: [56, 44, 96],
    textScale: [1, 0.85, 1.25],
  })
  useEffect(() => {
    const root = document.documentElement.style
    root.setProperty('--radius', `${v.radius}px`)
    root.setProperty('--time-column', `${v.timeColumn}px`)
    root.setProperty('font-size', `${16 * v.textScale}px`)
    const light = document.documentElement.classList.contains('dark') ? 0.56 : 0.5
    root.setProperty('--primary', `oklch(${light} ${v.accentChroma} ${v.accentHue})`)
  }, [v])
  return <DialRoot />
}
