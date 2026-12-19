import { createContext, useContext, useState } from "react"
import { Collapsible as CollapsiblePrimitive } from "@base-ui/react/collapsible"
import { cn } from "@/lib/utils"

const Sliding = createContext<{ on: boolean; stop: () => void }>({ on: false, stop: () => {} })

/** Slides open and closed for a mouse click. By keyboard, or when the app opens it, the change is instant. */
function Collapsible({ onOpenChange, ...props }: CollapsiblePrimitive.Root.Props) {
  const [on, setOn] = useState(false)
  return (
    <Sliding value={{ on, stop: () => setOn(false) }}>
      <CollapsiblePrimitive.Root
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

function CollapsibleTrigger({ ...props }: CollapsiblePrimitive.Trigger.Props) {
  return (
    <CollapsiblePrimitive.Trigger data-slot="collapsible-trigger" {...props} />
  )
}

/** `className` goes on an inner element, because padding on the panel itself would stop it from closing all the way. */
function CollapsibleContent({ className, children, ...props }: Omit<CollapsiblePrimitive.Panel.Props, "className"> & { className?: string }) {
  const { on, stop } = useContext(Sliding)
  return (
    <CollapsiblePrimitive.Panel
      data-slot="collapsible-content"
      className={cn(
        "flow-root",
        on && "h-(--collapsible-panel-height) overflow-hidden transition-[height,opacity] duration-180 ease-out data-ending-style:h-0 data-ending-style:opacity-0 data-ending-style:duration-140 data-starting-style:h-0 data-starting-style:opacity-0"
      )}
      onTransitionEnd={(e) => e.target === e.currentTarget && e.propertyName === "height" && stop()}
      {...props}
    >
      <div className={className}>{children}</div>
    </CollapsiblePrimitive.Panel>
  )
}

export { Collapsible, CollapsibleTrigger, CollapsibleContent }
