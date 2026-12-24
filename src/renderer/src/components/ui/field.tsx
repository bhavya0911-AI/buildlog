import { cn } from "cn"
import { Label } from "@/components/ui/label"
import { part } from "@/lib/part"

const layouts = {
  vertical: "flex-col *:w-full [&>.sr-only]:w-auto",
  horizontal: "flex-row items-center has-[>[data-slot=field-content]]:items-start *:data-[slot=field-label]:flex-auto has-[>[data-slot=field-content]]:[&>[role=checkbox],[role=radio]]:mt-px",
}

export const FieldSet = part("fieldset", "field-set", "flex flex-col gap-4 has-[>[data-slot=checkbox-group]]:gap-3 has-[>[data-slot=radio-group]]:gap-3")
export const FieldLegend = part("legend", "field-legend", "mb-1.5 font-medium data-[variant=label]:text-sm data-[variant=legend]:text-base", { "data-variant": "label" })
export const Field = ({ className, orientation = "vertical", ...props }: React.ComponentProps<"div"> & { orientation?: keyof typeof layouts }) =>
  <div role="group" data-slot="field" data-orientation={orientation} className={cn("group/field flex w-full gap-2 data-[invalid=true]:text-destructive", layouts[orientation], className)} {...props} />
export const FieldContent = part("div", "field-content", "group/field-content flex flex-1 flex-col gap-0.5 leading-snug")
export const FieldLabel = part(Label, "field-label", "group/field-label peer/field-label flex w-fit gap-2 leading-snug group-data-[disabled=true]/field:opacity-50 has-data-checked:border-primary/30 has-data-checked:bg-primary/5 has-[>[data-slot=field]]:rounded-lg has-[>[data-slot=field]]:border has-[>[data-slot=field]]:not-has-[:disabled,[data-disabled]]:hover:bg-muted/50 has-[>[data-slot=field]]:has-[:focus-visible]:border-ring has-[>[data-slot=field]]:has-[:focus-visible]:ring-3 has-[>[data-slot=field]]:has-[:focus-visible]:ring-ring/50 *:data-[slot=field]:p-2.5 dark:has-data-checked:border-primary/20 dark:has-data-checked:bg-primary/10 has-[>[data-slot=field]]:w-full has-[>[data-slot=field]]:flex-col")
export const FieldDescription = part("p", "field-description", "text-left text-sm leading-normal font-normal text-muted-foreground group-has-data-horizontal/field:text-balance [[data-variant=legend]+&]:-mt-1.5 last:mt-0 nth-last-2:-mt-1 [&>a]:underline [&>a]:underline-offset-4 [&>a:hover]:text-primary")
