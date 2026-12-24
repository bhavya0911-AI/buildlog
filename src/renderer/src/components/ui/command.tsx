import { Command as Base } from "cmdk"
import { SearchIcon } from "lucide-react"
import { cn } from "cn"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { InputGroup, InputGroupAddon } from "@/components/ui/input-group"
import { part } from "@/lib/part"

type DialogProps = Omit<React.ComponentProps<typeof Dialog>, "children"> & { title: string; description: string; className?: string; children: React.ReactNode }

export const CommandDialog = ({ title, description, children, className, ...props }: DialogProps) => (
  <Dialog {...props}>
    <DialogHeader className="sr-only">
      <DialogTitle>{title}</DialogTitle>
      <DialogDescription>{description}</DialogDescription>
    </DialogHeader>
    <DialogContent className={cn("top-1/3 translate-y-0 overflow-hidden rounded-xl! p-0", className)} showCloseButton={false}>{children}</DialogContent>
  </Dialog>
)

const Input = part(Base.Input, "command-input", "w-full text-sm outline-hidden disabled:cursor-not-allowed disabled:opacity-50")

export const CommandInput = (props: React.ComponentProps<typeof Base.Input>) => (
  <div data-slot="command-input-wrapper" className="p-1 pb-0">
    <InputGroup className="h-8! rounded-lg! border-input/30 bg-input/30 shadow-none! *:data-[slot=input-group-addon]:pl-2!">
      <Input {...props} />
      <InputGroupAddon><SearchIcon className="size-4 shrink-0 opacity-50" /></InputGroupAddon>
    </InputGroup>
  </div>
)

export const Command = part(Base, "command", "flex size-full flex-col overflow-hidden rounded-xl! bg-popover p-1 text-popover-foreground")
export const CommandList = part(Base.List, "command-list", "no-scrollbar max-h-72 scroll-py-1 overflow-x-hidden overflow-y-auto outline-none")
export const CommandEmpty = part(Base.Empty, "command-empty", "py-6 text-center text-sm")
export const CommandGroup = part(Base.Group, "command-group", "overflow-hidden p-1 text-foreground **:[[cmdk-group-heading]]:px-2 **:[[cmdk-group-heading]]:py-1.5 **:[[cmdk-group-heading]]:text-xs **:[[cmdk-group-heading]]:font-medium **:[[cmdk-group-heading]]:text-muted-foreground")
export const CommandItem = part(Base.Item, "command-item", "group/command-item relative flex cursor-default items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-hidden select-none in-data-[slot=dialog-content]:rounded-lg! data-[disabled=true]:pointer-events-none data-[disabled=true]:opacity-50 data-selected:bg-accent data-selected:text-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 data-selected:*:[svg]:text-foreground")
