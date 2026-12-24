import { Popover as Base } from "@base-ui/react/popover"
import { floating, part } from "@/lib/part"

export const Popover = part(Base.Root, "popover")
export const PopoverTrigger = part(Base.Trigger, "popover-trigger")
export const PopoverContent = floating(Base, "popover-content", "z-50 flex w-72 origin-(--transform-origin) flex-col gap-2.5 rounded-lg bg-popover p-2.5 text-sm text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-hidden duration-100 data-[side=bottom]:slide-in-from-top-2 data-[side=inline-end]:slide-in-from-left-2 data-[side=inline-start]:slide-in-from-right-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95")
export const PopoverTitle = part(Base.Title, "popover-title", "font-medium")
