import { part } from "@/lib/part"

export const Empty = part("div", "empty", "flex w-full min-w-0 flex-1 flex-col items-center justify-center gap-4 rounded-xl border-dashed p-6 text-center text-balance")
export const EmptyHeader = part("div", "empty-header", "flex max-w-sm flex-col items-center gap-2")
export const EmptyMedia = part("div", "empty-icon", "mb-2 flex shrink-0 items-center justify-center [&_svg]:pointer-events-none [&_svg]:shrink-0 flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground [&_svg:not([class*='size-'])]:size-4", { "data-variant": "icon" })
export const EmptyTitle = part("div", "empty-title", "font-heading text-sm font-medium")
export const EmptyDescription = part("div", "empty-description", "text-sm/relaxed text-muted-foreground [&>a]:underline [&>a]:underline-offset-4 [&>a:hover]:text-primary")
export const EmptyContent = part("div", "empty-content", "flex w-full max-w-sm min-w-0 flex-col items-center gap-2.5 text-sm text-balance")
