import { Children, Fragment, type ReactNode } from 'react'
import { Separator } from '@/components/ui/separator'
import { SidebarTrigger, useSidebar } from '@/components/ui/sidebar'
import { Hint, isMac, mod } from '@/components/hint'
import { cn } from '@/lib/utils'

interface TitleBarProps {
  title: ReactNode
  context?: ReactNode
  actions?: ReactNode
}

/** The window's header. It leaves room for the traffic lights when the sidebar is out of the way. */
export function TitleBar({ title, context, actions }: TitleBarProps) {
  const { state, isMobile } = useSidebar()
  const alone = isMobile || state === 'collapsed'
  return (
    <header className={cn('titlebar flex h-13 shrink-0 items-center gap-3 pr-4 pl-5 transition-[padding] duration-200 ease-out md:pl-8', alone && (isMac ? 'pl-21 md:pl-21' : 'pl-3 md:pl-3'))}>
      {alone && (
        <Hint label="Show sidebar" keys={`${mod}B`}>
          <SidebarTrigger className="text-muted-foreground" />
        </Hint>
      )}
      <div className="flex min-w-0 flex-1 items-baseline gap-2 text-base">
        {context && (
          <>
            <span className="hidden max-w-[35%] shrink-0 truncate text-muted-foreground lg:block">{context}</span>
            <span aria-hidden className="hidden text-subtle lg:block">/</span>
          </>
        )}
        <h1 className="truncate font-semibold">{title}</h1>
      </div>
      {actions && <div className="flex shrink-0 items-center gap-1.5">{actions}</div>}
    </header>
  )
}

/** Tabs and details under the title. They share its edges at any window width, whatever the page below does. */
export function TitleBarRow({ children }: { children: ReactNode }) {
  return <div className="flex w-full shrink-0 flex-wrap items-center justify-between gap-x-5 gap-y-2 pr-4 pb-2 pl-5 md:pl-8">{children}</div>
}

/** Dates and counts, read as one group: a thin line between each, closer together than to whatever sits beside them. */
export function Facts({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-center gap-2.5 whitespace-nowrap tabular-nums [&_svg]:size-3.5 [&_svg]:shrink-0 [&_svg]:text-subtle">
      {Children.toArray(children).map((fact, i) => (
        <Fragment key={i}>
          {i > 0 && <Separator orientation="vertical" className="h-3 bg-foreground/25 data-vertical:self-center" />}
          {fact}
        </Fragment>
      ))}
    </div>
  )
}

export function Fact({ icon, children, title }: { icon?: ReactNode; children: ReactNode; title?: string }) {
  return (
    <span title={title} className="inline-flex items-center gap-1.5">
      {icon}
      {children}
    </span>
  )
}
