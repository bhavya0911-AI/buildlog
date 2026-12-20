import { Fragment } from 'react'

/** Matches arrive wrapped in control characters, so transcript text is never treated as markup. */
export function Marked({ text }: { text: string }) {
  return text.split(/(\u0001[^\u0002]*\u0002)/).map((part, i) =>
    part.startsWith('\u0001') ? <mark key={i} className="rounded-[3px] bg-mark text-inherit">{part.slice(1, -1)}</mark> : <Fragment key={i}>{part}</Fragment>,
  )
}
