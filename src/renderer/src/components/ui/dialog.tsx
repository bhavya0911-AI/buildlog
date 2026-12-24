import { Dialog as Base } from "@base-ui/react/dialog"
import { XIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { part } from "@/lib/part"

const Portal = part(Base.Portal, "dialog-portal")
const Overlay = part(Base.Backdrop, "dialog-overlay", "fixed inset-0 isolate z-50 bg-black/10 duration-100 supports-backdrop-filter:backdrop-blur-xs data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0")
const Popup = part(Base.Popup, "dialog-content", "fixed top-1/2 left-1/2 z-50 grid w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 gap-4 rounded-xl bg-popover p-4 text-sm text-popover-foreground ring-1 ring-foreground/10 duration-100 outline-none sm:max-w-sm data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95")

/** The cross in a dialog's corner. */
export const CloseButton = ({ slot, className }: { slot: string; className: string }) => (
  <Base.Close data-slot={slot} render={<Button variant="ghost" className={className} size="icon-sm" />}>
    <XIcon />
    <span className="sr-only">Close</span>
  </Base.Close>
)

export const Dialog = part(Base.Root, "dialog")
export const DialogContent = ({ children, showCloseButton = true, ...props }: Base.Popup.Props & { showCloseButton?: boolean }) => (
  <Portal>
    <Overlay />
    <Popup {...props}>
      {children}
      {showCloseButton && <CloseButton slot="dialog-close" className="absolute top-2 right-2" />}
    </Popup>
  </Portal>
)
export const DialogHeader = part("div", "dialog-header", "flex flex-col gap-2")
export const DialogFooter = part("div", "dialog-footer", "-mx-4 -mb-4 flex flex-col-reverse gap-2 rounded-b-xl border-t bg-muted/50 p-4 sm:flex-row sm:justify-end")
export const DialogTitle = part(Base.Title, "dialog-title", "font-heading text-base leading-none font-medium")
export const DialogDescription = part(Base.Description, "dialog-description", "text-sm text-muted-foreground *:[a]:underline *:[a]:underline-offset-3 *:[a]:hover:text-foreground")
