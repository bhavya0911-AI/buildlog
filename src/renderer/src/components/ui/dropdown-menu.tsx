import { Menu as Base } from "@base-ui/react/menu"
import { CheckIcon } from "lucide-react"
import { cn } from "cn"
import { floating, part } from "@/lib/part"

const itemClasses = "group/dropdown-menu-item relative flex cursor-default items-center gap-1.5 rounded-md px-1.5 py-1 text-sm outline-hidden select-none focus:bg-accent focus:text-accent-foreground not-data-[variant=destructive]:focus:**:text-accent-foreground data-inset:pl-7 data-[variant=destructive]:text-destructive data-[variant=destructive]:focus:bg-destructive/10 data-[variant=destructive]:focus:text-destructive dark:data-[variant=destructive]:focus:bg-destructive/20 data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 data-[variant=destructive]:*:[svg]:text-destructive"
const radioClasses = "relative flex cursor-default items-center gap-1.5 rounded-md py-1 pr-8 pl-1.5 text-sm outline-hidden select-none focus:bg-accent focus:text-accent-foreground focus:**:text-accent-foreground data-inset:pl-7 data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4"

export const DropdownMenu = part(Base.Root, "dropdown-menu")
export const DropdownMenuTrigger = part(Base.Trigger, "dropdown-menu-trigger")
export const DropdownMenuContent = floating(Base, "dropdown-menu-content", "z-50 max-h-(--available-height) w-(--anchor-width) min-w-32 origin-(--transform-origin) overflow-x-hidden overflow-y-auto rounded-lg bg-popover p-1 text-popover-foreground shadow-md ring-1 ring-foreground/10 duration-100 outline-none data-[side=bottom]:slide-in-from-top-2 data-[side=inline-end]:slide-in-from-left-2 data-[side=inline-start]:slide-in-from-right-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:overflow-hidden data-closed:fade-out-0 data-closed:zoom-out-95", { align: "start" })
export const DropdownMenuGroup = part(Base.Group, "dropdown-menu-group")
export const DropdownMenuLabel = part(Base.GroupLabel, "dropdown-menu-label", "px-1.5 py-1 text-xs font-medium text-muted-foreground data-inset:pl-7")
export const DropdownMenuItem = ({ className, variant = "default", ...props }: Base.Item.Props & { variant?: "default" | "destructive" }) =>
  <Base.Item data-slot="dropdown-menu-item" data-variant={variant} className={cn(itemClasses, className)} {...props} />
export const DropdownMenuRadioGroup = part(Base.RadioGroup, "dropdown-menu-radio-group")
export const DropdownMenuRadioItem = ({ className, children, ...props }: Base.RadioItem.Props) => (
  <Base.RadioItem data-slot="dropdown-menu-radio-item" className={cn(radioClasses, className)} {...props}>
    <span className="pointer-events-none absolute right-2 flex items-center justify-center" data-slot="dropdown-menu-radio-item-indicator">
      <Base.RadioItemIndicator><CheckIcon /></Base.RadioItemIndicator>
    </span>
    {children}
  </Base.RadioItem>
)
export const DropdownMenuSeparator = part(Base.Separator, "dropdown-menu-separator", "-mx-1 my-1 h-px bg-border")
