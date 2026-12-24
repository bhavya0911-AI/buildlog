import { Dialog as Base } from "@base-ui/react/dialog"
import { CloseButton } from "@/components/ui/dialog"
import { part } from "@/lib/part"

const Portal = part(Base.Portal, "sheet-portal")
const Overlay = part(Base.Backdrop, "sheet-overlay", "fixed inset-0 z-50 bg-black/10 transition-opacity duration-150 data-ending-style:opacity-0 data-starting-style:opacity-0 supports-backdrop-filter:backdrop-blur-xs")
const Popup = part(Base.Popup, "sheet-content", "fixed z-50 flex flex-col gap-4 bg-popover bg-clip-padding text-sm text-popover-foreground shadow-lg transition duration-200 ease-in-out data-ending-style:opacity-0 data-starting-style:opacity-0 data-[side=bottom]:inset-x-0 data-[side=bottom]:bottom-0 data-[side=bottom]:h-auto data-[side=bottom]:border-t data-[side=bottom]:data-ending-style:translate-y-[2.5rem] data-[side=bottom]:data-starting-style:translate-y-[2.5rem] data-[side=left]:inset-y-0 data-[side=left]:left-0 data-[side=left]:h-full data-[side=left]:w-3/4 data-[side=left]:border-r data-[side=left]:data-ending-style:translate-x-[-2.5rem] data-[side=left]:data-starting-style:translate-x-[-2.5rem] data-[side=right]:inset-y-0 data-[side=right]:right-0 data-[side=right]:h-full data-[side=right]:w-3/4 data-[side=right]:border-l data-[side=right]:data-ending-style:translate-x-[2.5rem] data-[side=right]:data-starting-style:translate-x-[2.5rem] data-[side=top]:inset-x-0 data-[side=top]:top-0 data-[side=top]:h-auto data-[side=top]:border-b data-[side=top]:data-ending-style:translate-y-[-2.5rem] data-[side=top]:data-starting-style:translate-y-[-2.5rem] data-[side=left]:sm:max-w-sm data-[side=right]:sm:max-w-sm")

export const Sheet = part(Base.Root, "sheet")
export const SheetContent = ({ children, side = "right", ...props }: Base.Popup.Props & { side?: "right" | "left" }) => (
  <Portal>
    <Overlay />
    <Popup data-side={side} {...props}>
      {children}
      <CloseButton slot="sheet-close" className="absolute top-3 right-3" />
    </Popup>
  </Portal>
)
export const SheetHeader = part("div", "sheet-header", "flex flex-col gap-0.5 p-4")
export const SheetTitle = part(Base.Title, "sheet-title", "font-heading text-base font-medium text-foreground")
export const SheetDescription = part(Base.Description, "sheet-description", "text-sm text-muted-foreground")
