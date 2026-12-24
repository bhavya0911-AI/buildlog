import { createContext, useContext, useEffect, useState } from "react"
import { mergeProps } from "@base-ui/react/merge-props"
import { useRender } from "@base-ui/react/use-render"
import { PanelLeftIcon } from "lucide-react"
import { cn } from "cn"
import { Button } from "@/components/ui/button"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { Skeleton } from "@/components/ui/skeleton"
import { useIsMobile } from "@/hooks/use-mobile"
import { part } from "@/lib/part"

type Sidebar = { state: "expanded" | "collapsed"; isMobile: boolean; openMobile: boolean; setOpenMobile: (open: boolean) => void; toggle: () => void }

const Context = createContext<Sidebar | null>(null)
export const useSidebar = () => useContext(Context)!

/** Holds whether the sidebar is open. On a narrow window it is a sheet over the page instead. ⌘B toggles it. */
export function SidebarProvider({ className, style, ...props }: React.ComponentProps<"div">) {
  const isMobile = useIsMobile()
  const [open, setOpen] = useState(true)
  const [openMobile, setOpenMobile] = useState(false)
  const toggle = () => (isMobile ? setOpenMobile : setOpen)((open) => !open)

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "b" || !(event.metaKey || event.ctrlKey)) return
      event.preventDefault()
      toggle()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  })

  return (
    <Context value={{ state: open ? "expanded" : "collapsed", isMobile, openMobile, setOpenMobile, toggle }}>
      <div
        data-slot="sidebar-wrapper"
        style={{ "--sidebar-width": "16rem", "--sidebar-width-icon": "3rem", ...style } as React.CSSProperties}
        className={cn("group/sidebar-wrapper flex min-h-svh w-full has-data-[variant=inset]:bg-sidebar", className)}
        {...props}
      />
    </Context>
  )
}

export function Sidebar({ children }: { children: React.ReactNode }) {
  const { isMobile, state, openMobile, setOpenMobile } = useSidebar()
  if (isMobile) return (
    <Sheet open={openMobile} onOpenChange={setOpenMobile}>
      <SheetContent
        data-sidebar="sidebar"
        data-slot="sidebar"
        data-mobile="true"
        className="w-(--sidebar-width) bg-sidebar p-0 text-sidebar-foreground [&>button]:hidden"
        style={{ "--sidebar-width": "18rem" } as React.CSSProperties}
        side="left"
      >
        <SheetHeader className="sr-only">
          <SheetTitle>Sidebar</SheetTitle>
          <SheetDescription>Displays the mobile sidebar.</SheetDescription>
        </SheetHeader>
        <div className="flex h-full w-full flex-col">{children}</div>
      </SheetContent>
    </Sheet>
  )
  return (
    <div className="group peer hidden text-sidebar-foreground md:block" data-state={state} data-collapsible={state === "collapsed" ? "offcanvas" : ""} data-variant="sidebar" data-side="left" data-slot="sidebar">
      {/* Keeps the sidebar's room on the page, since the sidebar itself is fixed. */}
      <div data-slot="sidebar-gap" className="relative w-(--sidebar-width) bg-transparent transition-[width] duration-200 ease-out group-data-[collapsible=offcanvas]:w-0 group-data-[side=right]:rotate-180 group-data-[collapsible=icon]:w-(--sidebar-width-icon)" />
      <div data-slot="sidebar-container" data-side="left" className="fixed inset-y-0 z-10 hidden h-svh w-(--sidebar-width) transition-[left,right,width] duration-200 ease-out data-[side=left]:left-0 data-[side=left]:group-data-[collapsible=offcanvas]:left-[calc(var(--sidebar-width)*-1)] data-[side=right]:right-0 data-[side=right]:group-data-[collapsible=offcanvas]:right-[calc(var(--sidebar-width)*-1)] md:flex group-data-[collapsible=icon]:w-(--sidebar-width-icon) group-data-[side=left]:border-r group-data-[side=right]:border-l">
        <div data-sidebar="sidebar" data-slot="sidebar-inner" className="flex size-full flex-col bg-sidebar group-data-[variant=floating]:rounded-lg group-data-[variant=floating]:shadow-sm group-data-[variant=floating]:ring-1 group-data-[variant=floating]:ring-sidebar-border">{children}</div>
      </div>
    </div>
  )
}

export function SidebarTrigger(props: React.ComponentProps<typeof Button>) {
  const { toggle } = useSidebar()
  return (
    <Button data-sidebar="trigger" data-slot="sidebar-trigger" variant="ghost" size="icon-sm" onClick={toggle} {...props}>
      <PanelLeftIcon />
      <span className="sr-only">Toggle Sidebar</span>
    </Button>
  )
}

const piece = <T extends React.ElementType>(Tag: T, name: string, classes: string) => part(Tag, `sidebar-${name}`, classes, { "data-sidebar": name, ...(Tag === "button" && { type: "button" }) })

export const SidebarInset = part("main", "sidebar-inset", "relative flex w-full flex-1 flex-col bg-background md:peer-data-[variant=inset]:m-2 md:peer-data-[variant=inset]:ml-0 md:peer-data-[variant=inset]:rounded-xl md:peer-data-[variant=inset]:shadow-sm md:peer-data-[variant=inset]:peer-data-[state=collapsed]:ml-2")
export const SidebarHeader = piece("div", "header", "flex flex-col gap-2 p-2")
export const SidebarFooter = piece("div", "footer", "flex flex-col gap-2 p-2")
export const SidebarContent = piece("div", "content", "no-scrollbar flex min-h-0 flex-1 flex-col gap-0 overflow-auto group-data-[collapsible=icon]:overflow-hidden")
export const SidebarGroup = piece("div", "group", "relative flex w-full min-w-0 flex-col p-2")
export const SidebarGroupLabel = piece("div", "group-label", "flex h-8 shrink-0 items-center rounded-md px-2 text-xs font-medium text-sidebar-foreground/70 ring-sidebar-ring outline-hidden transition-[margin,opacity] duration-200 ease-linear group-data-[collapsible=icon]:-mt-8 group-data-[collapsible=icon]:opacity-0 focus-visible:ring-2 [&>svg]:size-4 [&>svg]:shrink-0")
export const SidebarGroupContent = piece("div", "group-content", "w-full text-sm")
export const SidebarMenu = piece("ul", "menu", "flex w-full min-w-0 flex-col gap-0")
export const SidebarMenuItem = piece("li", "menu-item", "group/menu-item relative")
export const SidebarMenuSub = piece("ul", "menu-sub", "mx-3.5 flex min-w-0 translate-x-px flex-col gap-1 border-l border-sidebar-border px-2.5 py-0.5 group-data-[collapsible=icon]:hidden")
export const SidebarMenuSubItem = piece("li", "menu-sub-item", "group/menu-sub-item relative")

const MenuButton = piece("button", "menu-button", "peer/menu-button group/menu-button flex w-full items-center gap-2 overflow-hidden rounded-md p-2 text-left text-sm ring-sidebar-ring outline-hidden transition-[width,height,padding] group-has-data-[sidebar=menu-action]/menu-item:pr-8 group-data-[collapsible=icon]:size-8! group-data-[collapsible=icon]:p-2! hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 active:bg-sidebar-accent active:text-sidebar-accent-foreground disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50 data-open:hover:bg-sidebar-accent data-open:hover:text-sidebar-accent-foreground data-active:bg-sidebar-accent data-active:font-medium data-active:text-sidebar-accent-foreground [&_svg]:size-4 [&_svg]:shrink-0 [&>span:last-child]:truncate hover:bg-sidebar-accent hover:text-sidebar-accent-foreground")

export const SidebarMenuButton = ({ isActive, size = "default", className, ...props }: React.ComponentProps<"button"> & { isActive?: boolean; size?: "default" | "sm" }) =>
  <MenuButton data-size={size} data-active={isActive ? "" : undefined} className={cn(size === "sm" ? "h-7 text-xs" : "h-8 text-sm", className)} {...props} />

export function SidebarMenuSkeleton() {
  const [width] = useState(() => `${Math.floor(Math.random() * 40) + 50}%`)
  return (
    <div data-slot="sidebar-menu-skeleton" data-sidebar="menu-skeleton" className="flex h-8 items-center gap-2 rounded-md px-2">
      <Skeleton className="h-4 max-w-(--skeleton-width) flex-1" data-sidebar="menu-skeleton-text" style={{ "--skeleton-width": width } as React.CSSProperties} />
    </div>
  )
}

export function SidebarMenuSubButton({ render, size = "md", isActive = false, className, ...props }: useRender.ComponentProps<"a"> & { size?: "sm" | "md"; isActive?: boolean }) {
  return useRender({
    defaultTagName: "a",
    props: mergeProps<"a">({ className: cn("flex h-7 min-w-0 -translate-x-px items-center gap-2 overflow-hidden rounded-md px-2 text-sidebar-foreground ring-sidebar-ring outline-hidden group-data-[collapsible=icon]:hidden hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 active:bg-sidebar-accent active:text-sidebar-accent-foreground disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50 data-[size=md]:text-sm data-[size=sm]:text-xs data-active:bg-sidebar-accent data-active:text-sidebar-accent-foreground [&>span:last-child]:truncate [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-sidebar-accent-foreground", className) }, props),
    render,
    state: { slot: "sidebar-menu-sub-button", sidebar: "menu-sub-button", size, active: isActive },
  })
}
