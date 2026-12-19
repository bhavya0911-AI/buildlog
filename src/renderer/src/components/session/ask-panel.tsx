import { useEffect, useRef, useState } from 'react'
import { ArrowUpIcon, CoinsIcon, SquareIcon, TriangleAlertIcon } from 'lucide-react'
import { Alert, AlertAction, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Bubble, BubbleContent } from '@/components/ui/bubble'
import { Button } from '@/components/ui/button'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupTextarea } from '@/components/ui/input-group'
import { Message, MessageContent } from '@/components/ui/message'
import { MessageScroller, MessageScrollerButton, MessageScrollerContent, MessageScrollerItem, MessageScrollerProvider, MessageScrollerViewport } from '@/components/ui/message-scroller'
import { Spinner } from '@/components/ui/spinner'
import { Markdown } from '@/components/markdown'
import { ClaudeNotice } from '@/components/session/claude-notice'
import type { useAiJob } from '@/hooks/use-ai-job'
import type { ClaudeStatus, Question, SessionSummary } from '@shared/types'

interface AskPanelProps {
  session: SessionSummary
  claude: ClaudeStatus | null
  job: ReturnType<typeof useAiJob>
  onCheckClaude: () => void
  onRequest: (seq: number) => void
}

const STARTERS = ['What was built in this session, and what is left to do?', 'Which bugs came up, and how was each one fixed?', 'Which decisions shaped the project, and why were they made?']

export function AskPanel({ session, claude, job, onCheckClaude, onRequest }: AskPanelProps) {
  const [questions, setQuestions] = useState<Question[] | null>(null)
  const [draft, setDraft] = useState('')
  const input = useRef<HTMLTextAreaElement>(null)
  const { state, start, cancel, reset } = job
  const running = state.phase === 'running'

  useEffect(() => {
    void window.buildlog.listQuestions(session.id).then(setQuestions)
  }, [session.id, state.runs])

  if (claude && claude.state !== 'ready' && !questions?.length) return <div className="min-h-0 flex-1 border-t"><ClaudeNotice status={claude} onCheck={onCheckClaude} /></div>

  const ask = (text: string) => {
    const question = text.trim()
    if (!question || running || claude?.state !== 'ready') return
    setDraft('')
    void start('Reading the session', question, (jobId) => window.buildlog.ask(session.id, question, jobId))
  }
  const empty = questions?.length === 0 && state.phase === 'idle'

  return (
    <div className="flex min-h-0 flex-1 flex-col border-t">
      {empty ? (
        <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-end gap-1 px-5 pb-4 md:px-8">
          <h2 className="text-lg font-semibold">Ask about this session</h2>
          <p className="mb-4 max-w-prose text-sm text-muted-foreground">Claude answers only from the recorded history and links to the requests it used.</p>
          <ul className="-mx-2.5 flex flex-col items-start">
            {STARTERS.map((s) => <li key={s}><Button variant="ghost" size="sm" className="h-auto py-1.5 text-left font-normal whitespace-normal" onClick={() => ask(s)} disabled={claude?.state !== 'ready'}>{s}</Button></li>)}
          </ul>
        </div>
      ) : (
        <MessageScrollerProvider autoScroll defaultScrollPosition="end">
          <MessageScroller className="flex-1">
            <MessageScrollerViewport>
              <MessageScrollerContent className="mx-auto w-full max-w-3xl px-5 py-6 md:px-8">
                {questions?.map((q) => (
                  <Exchange key={q.id} id={q.id} question={q.question}><Markdown onRequest={onRequest} size="compact" className="text-base leading-6">{q.answer}</Markdown></Exchange>
                ))}
                {state.phase === 'running' && (
                  <Exchange id="running" question={state.input}>
                    {state.text ? <Markdown onRequest={onRequest} className="text-base leading-6">{state.text}</Markdown> : <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Spinner />{state.message}</p>}
                  </Exchange>
                )}
                {state.phase === 'error' && (
                  <Exchange id="error" question={state.input}>
                    <Alert variant="destructive">
                      <TriangleAlertIcon />
                      <AlertTitle>Claude could not answer</AlertTitle>
                      <AlertDescription>{state.message}</AlertDescription>
                      <AlertAction><Button variant="outline" size="xs" onClick={() => ask(state.input)}>Try again</Button></AlertAction>
                    </Alert>
                  </Exchange>
                )}
              </MessageScrollerContent>
            </MessageScrollerViewport>
            <MessageScrollerButton />
          </MessageScroller>
        </MessageScrollerProvider>
      )}
      <form
        className="mx-auto w-full max-w-3xl shrink-0 px-5 pb-5 md:px-8"
        onSubmit={(e) => {
          e.preventDefault()
          ask(draft)
        }}
      >
        <InputGroup>
          <InputGroupTextarea
            ref={input}
            autoFocus
            rows={1}
            value={draft}
            aria-label="Your question"
            placeholder="Ask what changed, when, or why"
            className="max-h-40 min-h-9"
            disabled={claude?.state !== 'ready'}
            onChange={(e) => {
              setDraft(e.target.value)
              if (state.phase === 'error') reset()
            }}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return
              e.preventDefault()
              ask(draft)
            }}
          />
          <InputGroupAddon align="block-end">
            <Badge variant="secondary"><CoinsIcon data-icon="inline-start" />Uses Claude tokens</Badge>
            <span className="min-w-0 flex-1 text-xs font-normal text-subtle">Asking sends this session’s history to Claude through your Claude Code account.</span>
            {running ? (
              <InputGroupButton size="icon-xs" variant="outline" aria-label="Stop" onClick={cancel}><SquareIcon /></InputGroupButton>
            ) : (
              <InputGroupButton type="submit" size="icon-xs" variant="default" aria-label="Ask" aria-disabled={!draft.trim() || claude?.state !== 'ready'} className="aria-disabled:opacity-40"><ArrowUpIcon /></InputGroupButton>
            )}
          </InputGroupAddon>
        </InputGroup>
      </form>
    </div>
  )
}

function Exchange({ id, question, children }: { id: string; question: string; children: React.ReactNode }) {
  return (
    <>
      <MessageScrollerItem messageId={`${id}:q`} scrollAnchor>
        <Message align="end"><MessageContent><Bubble variant="muted" align="end"><BubbleContent className="whitespace-pre-wrap">{question}</BubbleContent></Bubble></MessageContent></Message>
      </MessageScrollerItem>
      <MessageScrollerItem messageId={`${id}:a`}>
        <Message><MessageContent>{children}</MessageContent></Message>
      </MessageScrollerItem>
    </>
  )
}
