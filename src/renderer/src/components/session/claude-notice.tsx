import { PlugZapIcon, RefreshCwIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import type { ClaudeStatus } from '@shared/types'

const TITLE = { missing: 'Claude Code not found', 'signed-out': 'Claude Code is signed out', outdated: 'Claude Code needs an update', error: 'Claude Code did not respond', ready: '' }

/** Shown in place of the AI features. Everything else in the app works without Claude. */
export function ClaudeNotice({ status, onCheck, onBack }: { status: ClaudeStatus; onCheck: () => void; onBack?: () => void }) {
  return (
    <Empty className="min-h-96">
      <EmptyHeader>
        <EmptyMedia variant="icon"><PlugZapIcon /></EmptyMedia>
        <EmptyTitle>{TITLE[status.state]}</EmptyTitle>
        <EmptyDescription>{status.message} The timeline, search, exports and stories you already have keep working without it.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button variant="outline" size="sm" onClick={onCheck}><RefreshCwIcon data-icon="inline-start" />Check again</Button>
        {onBack && <Button variant="ghost" size="sm" onClick={onBack}>Back</Button>}
      </EmptyContent>
    </Empty>
  )
}
