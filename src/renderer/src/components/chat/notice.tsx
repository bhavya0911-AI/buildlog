import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { LiveDot } from '@/components/sync-badge'
import type { useProvider } from '@/hooks/use-provider'

/** Stands where the message box goes while nothing can be sent. */
export function Notice({ title, text, action, live, meter }: { title: string; text: string; action?: ReactNode; live?: boolean; meter?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border px-3 py-2.5">
      <div className="min-w-56 flex-1">
        <p className="flex items-center gap-2 text-sm font-medium">{live && <LiveDot />}{title}</p>
        <p className="text-sm text-muted-foreground">{text}</p>
      </div>
      {(action || meter) && <div className="flex flex-wrap items-center gap-2">{meter}{action}</div>}
    </div>
  )
}

export function ProviderActions({ name, provider }: { name: string; provider: ReturnType<typeof useProvider> }) {
  return (
    <div className="flex items-center gap-2">
      {provider.signedOut && (
        <Button size="sm" disabled={provider.connecting} onClick={() => void provider.connect()}>
          {provider.connecting ? 'Signing in…' : `Sign in to ${name}`}
        </Button>
      )}
      <Button variant="outline" size="sm" disabled={provider.connecting} onClick={provider.retry}>Check again</Button>
    </div>
  )
}
