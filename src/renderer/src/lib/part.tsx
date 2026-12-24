import type { ComponentProps, ComponentType, ElementType, ReactNode } from 'react'
import { cn } from 'cn'

/** An element with a name for styling (`data-slot`), its classes and fixed props. What a caller passes is added on top. */
export function part<T extends ElementType>(Tag: T, slot: string, classes?: string, preset?: Record<string, unknown>) {
  const Element = Tag as ElementType
  return ({ className, ...props }: ComponentProps<T>) => <Element data-slot={slot} {...preset} {...((classes || className) && { className: cn(classes, className) })} {...props} />
}

type Place = { side?: 'top' | 'bottom' | 'left' | 'right'; align?: 'start' | 'center' | 'end'; sideOffset?: number }
type Layers = Record<'Portal' | 'Positioner' | 'Popup', ComponentType<any>>

/** A popup that floats beside whatever opened it. `after` follows its content. */
export function floating({ Portal, Positioner, Popup }: Layers, slot: string, classes: string, usual?: Place, after?: ReactNode) {
  return ({ side = usual?.side ?? 'bottom', align = usual?.align ?? 'center', sideOffset = 4, className, children, ...props }: Place & ComponentProps<'div'>) => (
    <Portal>
      <Positioner className="isolate z-50 outline-none" {...{ side, align, sideOffset }}>
        <Popup data-slot={slot} className={cn(classes, className)} {...props}>{children}{after}</Popup>
      </Positioner>
    </Portal>
  )
}
