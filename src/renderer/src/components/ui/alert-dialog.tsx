import { AlertDialog as Base } from "@base-ui/react/alert-dialog"
import { Button } from "@/components/ui/button"
import { part } from "@/lib/part"

const Portal = part(Base.Portal, "alert-dialog-portal")
const Overlay = part(Base.Backdrop, "alert-dialog-overlay", "fixed inset-0 isolate z-50 bg-black/10 duration-100 supports-backdrop-filter:backdrop-blur-xs data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0")
const Popup = part(Base.Popup, "alert-dialog-content", "group/alert-dialog-content fixed top-1/2 left-1/2 z-50 grid w-full -translate-x-1/2 -translate-y-1/2 gap-4 rounded-xl bg-popover p-4 text-popover-foreground ring-1 ring-foreground/10 duration-100 outline-none data-[size=default]:max-w-xs data-[size=sm]:max-w-xs data-[size=default]:sm:max-w-sm data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95", { "data-size": "default" })

export const AlertDialog = part(Base.Root, "alert-dialog")
export const AlertDialogContent = (props: Base.Popup.Props) => <Portal><Overlay /><Popup {...props} /></Portal>
export const AlertDialogHeader = part("div", "alert-dialog-header", "grid grid-rows-[auto_1fr] place-items-center gap-1.5 text-center has-data-[slot=alert-dialog-media]:grid-rows-[auto_auto_1fr] has-data-[slot=alert-dialog-media]:gap-x-4 sm:group-data-[size=default]/alert-dialog-content:place-items-start sm:group-data-[size=default]/alert-dialog-content:text-left sm:group-data-[size=default]/alert-dialog-content:has-data-[slot=alert-dialog-media]:grid-rows-[auto_1fr]")
export const AlertDialogFooter = part("div", "alert-dialog-footer", "-mx-4 -mb-4 flex flex-col-reverse gap-2 rounded-b-xl border-t bg-muted/50 p-4 group-data-[size=sm]/alert-dialog-content:grid group-data-[size=sm]/alert-dialog-content:grid-cols-2 sm:flex-row sm:justify-end")
export const AlertDialogTitle = part(Base.Title, "alert-dialog-title", "font-heading text-base font-medium sm:group-data-[size=default]/alert-dialog-content:group-has-data-[slot=alert-dialog-media]/alert-dialog-content:col-start-2")
export const AlertDialogDescription = part(Base.Description, "alert-dialog-description", "text-sm text-balance text-muted-foreground md:text-pretty *:[a]:underline *:[a]:underline-offset-3 *:[a]:hover:text-foreground")
export const AlertDialogAction = part(Button, "alert-dialog-action")
export const AlertDialogCancel = part(Base.Close, "alert-dialog-cancel", "", { render: <Button variant="outline" /> })
