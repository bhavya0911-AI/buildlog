import { useState } from 'react'
import { Confirm } from '@/components/pieces'
import { count } from '@/lib/format'
import type { ProjectSummary, SessionSummary } from '@shared/types'

export type DeleteTarget = { project: ProjectSummary } | { session: SessionSummary }

function describe(target: DeleteTarget): string {
  const sessions = 'project' in target ? target.project.sessions : [target.session]
  const lost = sessions.filter((s) => s.syncState === 'archived').length
  const all = lost === sessions.length
  const what = 'project' in target
    ? `All ${count(sessions.length, 'session')} (including any hidden sessions), the plan and stories will be removed from Buildlog.`
    : `“${target.session.title}” will be removed from Buildlog, with its documentation and answers.`
  const safe = `Your project files${all ? '' : ' and the original history'} are not touched.`
  const back = all
    ? `The source app no longer has ${sessions.length === 1 ? 'this session' : 'these sessions'}, so this cannot be undone.`
    : lost
      ? `Settings can bring the timelines back, except for ${lost} that the source app no longer has.`
      : `Settings can bring the ${sessions.length === 1 ? 'timeline' : 'timelines'} back.`
  const live = sessions.some((s) => s.syncState === 'live') ? 'What you still do in a running session will not show up either.' : ''
  return [what, safe, back, live].filter(Boolean).join(' ')
}

export function DeleteDialog({ target, onClose, onDelete }: { target: DeleteTarget | null; onClose: () => void; onDelete: (target: DeleteTarget) => void }) {
  // Keeps the words in place while the dialog fades out.
  const [shown, setShown] = useState(target)
  if (target && target !== shown) setShown(target)
  const [title, action] = shown && 'project' in shown ? [`Delete ${shown.project.name}?`, 'Delete project'] : ['Delete this session?', 'Delete session']
  // Always there, closed at first: a dialog that starts out open takes the click that opened it for a key press, and shows a focus ring.
  return <Confirm open={target !== null} title={title} text={shown && describe(shown)} action={action} destructive className="max-w-full wrap-anywhere" onClose={onClose} onConfirm={() => shown && onDelete(shown)} />
}
