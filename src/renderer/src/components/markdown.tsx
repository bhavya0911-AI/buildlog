import { memo, useMemo } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { cn } from '@/lib/utils'

interface MarkdownProps {
  children: string
  /** Called with a request number when a reference such as [#12] is clicked. */
  onRequest?: (seq: number) => void
  size?: 'compact' | 'reading'
  className?: string
}

const linkRequests = (text: string) =>
  text.replace(/\[((?:#\d+)(?:\s*(?:,|and|to|–|-)\s*#\d+)*)\](?!\()/g, (_m, list: string) => list.replace(/#(\d+)/g, '[#$1](#request-$1)'))

export const Markdown = memo(function Markdown({ children, onRequest, size = 'compact', className }: MarkdownProps) {
  const components = useMemo<Components>(
    () => ({
      a: ({ href = '', children: label }) => {
        const seq = /^#request-(\d+)$/.exec(href)?.[1]
        if (seq)
          return (
            <button type="button" onClick={() => onRequest?.(Number(seq))} className="rounded-sm font-medium text-link tabular-nums underline-offset-2 hover:underline">
              {label}
            </button>
          )
        if (/^https?:/i.test(href)) return <a href={href} target="_blank" rel="noreferrer" className="text-link underline-offset-2 hover:underline">{label}</a>
        // Paths and app links only meant something inside the original conversation.
        return <span className="font-medium">{label}</span>
      },
      img: ({ alt }) => <span className="text-muted-foreground">[image{alt ? `: ${alt}` : ''}]</span>,
      table: ({ children: rows }) => (
        <div className="my-3 overflow-x-auto rounded-lg border">
          <table className="w-full text-left text-sm">{rows}</table>
        </div>
      ),
    }),
    [onRequest],
  )
  return (
    <div
      className={cn(
        'min-w-0 wrap-break-word [&>*:first-child]:mt-0 [&>*:last-child]:mb-0',
        '[&_p]:my-2 [&_ul]:my-2 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:my-2 [&_ol]:list-decimal [&_ol]:pl-5 [&_li]:my-1 [&_li]:marker:text-subtle',
        '[&_strong]:font-semibold [&_hr]:my-5 [&_blockquote]:my-2 [&_blockquote]:border-l-2 [&_blockquote]:pl-3 [&_blockquote]:text-muted-foreground',
        '[&_code]:rounded-[4px] [&_code]:bg-muted [&_code]:px-1 [&_code]:py-px [&_code]:font-mono [&_code]:text-[0.9em]',
        '[&_pre]:my-3 [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:border [&_pre]:bg-muted/50 [&_pre]:p-3 [&_pre]:text-xs [&_pre_code]:bg-transparent [&_pre_code]:p-0',
        '[&_th]:border-b [&_th]:bg-muted/50 [&_th]:px-3 [&_th]:py-1.5 [&_th]:font-medium [&_th]:whitespace-nowrap [&_td]:border-b [&_td]:px-3 [&_td]:py-2 [&_td]:align-top [&_tr:last-child_td]:border-b-0',
        '[&_h1]:text-xl [&_h1]:font-semibold [&_h2]:font-semibold [&_h3]:font-semibold [&_h4]:font-medium',
        size === 'compact' && 'text-sm leading-[1.45rem] [&_h1]:my-3 [&_h1]:text-base [&_h2]:mt-4 [&_h2]:mb-1.5 [&_h3]:mt-3 [&_h3]:mb-1',
        size === 'reading' && 'text-base leading-6 [&_h1]:mb-3 [&_h2]:mt-9 [&_h2]:mb-3 [&_h2]:text-lg [&_h3]:mt-6 [&_h3]:mb-2 [&_h3]:text-muted-foreground [&_h4]:mt-4',
        className,
      )}
    >
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {linkRequests(children)}
      </ReactMarkdown>
    </div>
  )
})
