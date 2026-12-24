import { part } from "@/lib/part"

export const Message = part("div", "message", "group/message relative flex w-full min-w-0 gap-2 text-sm data-[align=end]:flex-row-reverse", { "data-align": "start" })
export const MessageContent = part("div", "message-content", "flex w-full min-w-0 flex-col gap-2.5 wrap-break-word group-data-[align=end]/message:*:data-slot:self-end")
