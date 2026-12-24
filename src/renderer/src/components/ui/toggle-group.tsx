import { createContext, useContext } from "react"
import { Toggle } from "@base-ui/react/toggle"
import { ToggleGroup as Base } from "@base-ui/react/toggle-group"
import { cn } from "cn"

type Look = { variant?: "default" | "outline"; size?: "default" | "sm"; spacing?: number }

const looks = {
  default: "bg-transparent",
  outline: "border border-input bg-transparent text-muted-foreground hover:bg-muted",
}
const sizes = {
  default: "h-8 min-w-8 px-2.5 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2",
  sm: "h-7 min-w-7 rounded-[min(var(--radius-md),12px)] px-2.5 text-[0.8rem] has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3.5",
}
const group = "group/toggle-group flex w-fit flex-row items-center gap-[--spacing(var(--gap))] rounded-lg data-[size=sm]:rounded-[min(var(--radius-md),10px)] data-vertical:flex-col data-vertical:items-stretch"
const item = "shrink-0 group-data-[spacing=0]/toggle-group:rounded-none group-data-[spacing=0]/toggle-group:px-2 focus:z-10 focus-visible:z-10 group-data-[spacing=0]/toggle-group:has-data-[icon=inline-end]:pr-1.5 group-data-[spacing=0]/toggle-group:has-data-[icon=inline-start]:pl-1.5 group-data-horizontal/toggle-group:data-[spacing=0]:first:rounded-l-lg group-data-vertical/toggle-group:data-[spacing=0]:first:rounded-t-lg group-data-horizontal/toggle-group:data-[spacing=0]:last:rounded-r-lg group-data-vertical/toggle-group:data-[spacing=0]:last:rounded-b-lg group-data-horizontal/toggle-group:data-[spacing=0]:data-[variant=outline]:border-l-0 group-data-vertical/toggle-group:data-[spacing=0]:data-[variant=outline]:border-t-0 group-data-horizontal/toggle-group:data-[spacing=0]:data-[variant=outline]:first:border-l group-data-vertical/toggle-group:data-[spacing=0]:data-[variant=outline]:first:border-t group/toggle inline-flex items-center justify-center gap-1 rounded-lg text-sm font-medium whitespace-nowrap transition-colors duration-100 outline-none hover:bg-muted hover:text-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 aria-pressed:bg-accent aria-pressed:text-foreground dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4"

const Shared = createContext<Look>({})

export const ToggleGroup = ({ className, variant, size, spacing = 2, children, ...props }: Base.Props & Look) => (
  <Base
    data-slot="toggle-group"
    data-variant={variant}
    data-size={size}
    data-spacing={spacing}
    data-orientation="horizontal"
    style={{ "--gap": spacing } as React.CSSProperties}
    className={cn(group, className)}
    {...props}
  >
    <Shared value={{ variant, size, spacing }}>{children}</Shared>
  </Base>
)

export function ToggleGroupItem({ className, ...props }: Toggle.Props) {
  const { variant = "default", size = "default", spacing } = useContext(Shared)
  return <Toggle data-slot="toggle-group-item" data-variant={variant} data-size={size} data-spacing={spacing} className={cn(item, looks[variant], sizes[size], className)} {...props} />
}
