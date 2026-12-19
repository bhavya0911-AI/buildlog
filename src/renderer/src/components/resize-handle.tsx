import { useCallback, useEffect, useState } from 'react'
import { cn } from '@/lib/utils'

/** A panel width you set by dragging its edge. Kept on this computer, for next time. */
export function usePanelWidth(key: string, initial: number, min: number, max: number) {
  const clamp = useCallback((n: number) => Math.round(Math.min(max, Math.max(min, n))), [min, max])
  const [width, setWidth] = useState(() => {
    const saved = Number(localStorage.getItem(`width:${key}`))
    return saved ? clamp(saved) : initial
  })
  useEffect(() => {
    if (width === initial) localStorage.removeItem(`width:${key}`)
    else localStorage.setItem(`width:${key}`, String(width))
  }, [key, width, initial])
  return { width, setWidth: (n: number) => setWidth(clamp(n)), reset: () => setWidth(initial), min, max, initial }
}

interface HandleProps {
  label: string
  panel: ReturnType<typeof usePanelWidth>
  /** The panel is on the right, so dragging left makes it wider. */
  side: 'left' | 'right'
  className?: string
  style?: React.CSSProperties
}

/** The edge of a panel. Drag it, or focus it and use the arrow keys. A double-click puts the width back. */
export function ResizeHandle({ label, panel, side, className, style }: HandleProps) {
  const [dragging, setDragging] = useState(false)
  const grow = side === 'left' ? 1 : -1
  const start = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    event.preventDefault()
    const from = event.clientX
    const was = panel.width
    const target = event.currentTarget
    target.setPointerCapture(event.pointerId)
    setDragging(true)
    document.documentElement.dataset.resizing = ''
    const move = (e: PointerEvent) => panel.setWidth(was + (e.clientX - from) * grow)
    const end = () => {
      setDragging(false)
      delete document.documentElement.dataset.resizing
      target.removeEventListener('pointermove', move)
      target.removeEventListener('pointerup', end)
      target.removeEventListener('pointercancel', end)
    }
    target.addEventListener('pointermove', move)
    target.addEventListener('pointerup', end)
    target.addEventListener('pointercancel', end)
  }
  const key = (event: React.KeyboardEvent) => {
    const step = event.shiftKey ? 48 : 16
    if (event.key === 'ArrowLeft') panel.setWidth(panel.width - step * grow)
    else if (event.key === 'ArrowRight') panel.setWidth(panel.width + step * grow)
    else if (event.key === 'Home') panel.setWidth(panel.min)
    else if (event.key === 'End') panel.setWidth(panel.max)
    else if (event.key === 'Enter') panel.reset()
    else return
    event.preventDefault()
  }
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuemin={panel.min}
      aria-valuemax={panel.max}
      aria-valuenow={panel.width}
      tabIndex={0}
      title="Drag to resize. Double-click to reset."
      data-no-drag
      onPointerDown={start}
      onDoubleClick={panel.reset}
      onKeyDown={key}
      style={style}
      className={cn(
        'group/handle z-20 flex w-2 cursor-col-resize touch-none justify-center outline-none select-none',
        className,
      )}
    >
      <span className={cn('h-full w-px transition-colors', dragging ? 'bg-ring' : 'bg-transparent group-hover/handle:bg-ring/60 group-focus-visible/handle:bg-ring')} />
    </div>
  )
}
