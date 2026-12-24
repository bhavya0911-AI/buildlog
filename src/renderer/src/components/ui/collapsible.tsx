import { createContext, useContext, useState } from "react"
import { Collapsible as Base } from "@base-ui/react/collapsible"
import { part } from "@/lib/part"

const Sliding = createContext<{ on: boolean; stop: () => void }>({ on: false, stop: () => {} })
const slide = "h-(--collapsible-panel-height) overflow-hidden transition-[height,opacity] duration-180 ease-out data-ending-style:h-0 data-ending-style:opacity-0 data-ending-style:duration-140 data-starting-style:h-0 data-starting-style:opacity-0"

/** Slides open and closed for a mouse click. By keyboard, or when the app opens it, the change is instant. */
export function Collapsible({ onOpenChange, ...props }: Base.Root.Props) {
  const [on, setOn] = useState(false)
  return (
    <Sliding value={{ on, stop: () => setOn(false) }}>
      <Base.Root
        data-slot="collapsible"
        onOpenChange={(open, details) => {
          // A click made with the keyboard counts zero presses.
          setOn((details.event as MouseEvent).detail > 0)
          onOpenChange?.(open, details)
        }}
        {...props}
      />
    </Sliding>
  )
}

export const CollapsibleTrigger = part(Base.Trigger, "collapsible-trigger")

/** `className` goes on an inner element, because padding on the panel itself would stop it from closing all the way. */
export function CollapsibleContent({ className, children }: { className?: string; children: React.ReactNode }) {
  const { on, stop } = useContext(Sliding)
  return (
    <Base.Panel data-slot="collapsible-content" className={on ? `flow-root ${slide}` : "flow-root"} onTransitionEnd={(e) => e.target === e.currentTarget && e.propertyName === "height" && stop()}>
      <div className={className}>{children}</div>
    </Base.Panel>
  )
}
