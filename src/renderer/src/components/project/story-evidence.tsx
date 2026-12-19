import type { ReactNode } from 'react'
import { ChevronRightIcon } from 'lucide-react'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Hint } from '@/components/hint'
import { count, date } from '@/lib/format'
import type { Actor, Basis, Story, StoryDecision, StoryNote, StorySuggestion } from '@shared/types'

const BY: Record<Actor, string> = { you: 'You', claude: 'Claude', both: 'You and Claude' }
const BASIS: Record<Basis, [string, string]> = {
  said: ['You said so', 'You wrote this in a request.'],
  shown: ['Shown in the sessions', 'The conversation, a change or a result demonstrates it.'],
  interpreted: ['Claude’s interpretation', 'Nobody said this. It is how Claude reads the pattern.'],
}
const SUPPORT: Record<StoryDecision['support'], string> = { tested: 'Backed by a test or result', judgement: 'A judgement call', unclear: 'Grounds not recorded' }
const RESPONSE: Record<StorySuggestion['response'], string> = { accepted: 'Accepted', changed: 'Accepted with changes', rejected: 'Turned down', unanswered: 'No answer recorded' }

/** Claude writes some notes as fragments. They need a full stop before the next sentence starts. */
const sentence = (text: string) => (/[.!?…]["”’)]?$/.test(text) ? text : `${text}.`)

/** Everything the documents were written from, with who did what and how it is known. */
export function StoryEvidence({ story, onSources }: { story: Story; onSources: (refs: number[]) => void }) {
  const a = story.analysis
  const events = new Map(a.events.map((e) => [e.id, e]))
  const fixed = story.checks.filter((c) => c.status === 'fixed')
  return (
    <div className="flex flex-col gap-10">
      <p className="text-muted-foreground">Claude’s notes on every session, which the documents were written from. They stay complete even when a document is short.</p>
      {(story.gaps.length > 0 || a.unknowns.length > 0) && (
        <Group title="Not in the record">
          <ul className="flex list-disc flex-col gap-1.5 pl-5 marker:text-subtle">{[...story.gaps, ...a.unknowns].map((g) => <li key={g}>{g}</li>)}</ul>
        </Group>
      )}
      {a.decisions.length > 0 && (
        <Group title="Decisions">
          {a.decisions.map((d, i) => (
            <Item key={i} title={d.title} refs={d.refs} onSources={onSources} facts={[BY[d.by], SUPPORT[d.support]]} basis={d.basis}>
              {sentence(d.reason ?? 'No reason was recorded')}
              {d.alternatives.length > 0 && ` Not chosen: ${sentence(d.alternatives.join('; '))}`}
            </Item>
          ))}
        </Group>
      )}
      {a.suggestions.length > 0 && (
        <Group title="What Claude suggested">
          {a.suggestions.map((s, i) => <Item key={i} title={s.title} refs={s.refs} onSources={onSources} facts={[RESPONSE[s.response]]}>{s.reason}</Item>)}
        </Group>
      )}
      <Notes title="Where it was hard" notes={a.struggles} onSources={onSources} />
      <Notes title="Lessons" notes={a.lessons} onSources={onSources} />
      <Group title="Everything that happened">
        {a.milestones.map((m, i) => {
          const mine = m.events.flatMap((id) => events.get(id) ?? [])
          return (
            <Collapsible key={i} className="border-b last:border-b-0">
              <CollapsibleTrigger className="group/row flex w-full items-start gap-2 rounded-md py-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <ChevronRightIcon className="mt-1 size-3.5 shrink-0 text-subtle transition-transform duration-150 ease-out group-data-panel-open/row:rotate-90" />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="flex items-baseline gap-3">
                    <span className="flex-1 font-medium">{m.title}</span>
                    <span className="shrink-0 text-sm text-muted-foreground tabular-nums">{count(mine.length, 'event')}</span>
                  </span>
                  <span className="text-sm text-muted-foreground">{m.summary}</span>
                </span>
              </CollapsibleTrigger>
              <CollapsibleContent className="pb-2 pl-5.5">
                {mine.map((e) => (
                  <Item key={e.id} title={e.title} refs={e.refs} onSources={onSources} facts={[date(e.ts), BY[e.by], e.topic]} basis={e.basis}>
                    {e.detail}
                    {e.quote && <span className="mt-1 block text-foreground">“{e.quote}”</span>}
                  </Item>
                ))}
              </CollapsibleContent>
            </Collapsible>
          )
        })}
      </Group>
      {fixed.length > 0 && (
        <Group title="Corrected before you saw it">
          {fixed.map((c) => (
            <div key={c.id} className="border-b py-2.5 text-sm last:border-b-0">
              <p className="text-muted-foreground line-through decoration-subtle/60">{c.text}</p>
              <p className="mt-0.5">{c.problem}</p>
            </div>
          ))}
        </Group>
      )}
    </div>
  )
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="mb-1.5 text-lg font-semibold">{title}</h2>
      {children}
    </section>
  )
}

function Notes({ title, notes, onSources }: { title: string; notes: StoryNote[]; onSources: (refs: number[]) => void }) {
  if (!notes.length) return null
  return <Group title={title}>{notes.map((n, i) => <Item key={i} title={n.text} plain refs={n.refs} onSources={onSources} facts={[]} basis={n.basis} />)}</Group>
}

function Item({ title, plain, facts, basis, refs, onSources, children }: { title: string; plain?: boolean; facts: string[]; basis?: Basis; refs: number[]; onSources: (refs: number[]) => void; children?: ReactNode }) {
  return (
    <div className="border-b py-2.5 last:border-b-0">
      <p className={plain ? undefined : 'font-medium'}>{title}</p>
      {children && <div className="text-sm text-muted-foreground">{children}</div>}
      <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-subtle">
        {facts.map((f) => <span key={f}>{f}</span>)}
        {basis && <Hint label={BASIS[basis][1]} side="top"><span className={basis === 'interpreted' ? 'text-tone-fix' : undefined}>{BASIS[basis][0]}</span></Hint>}
        {refs.length > 0 && <button type="button" onClick={() => onSources(refs)} className="rounded-sm text-link underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">{refs.length === 1 ? `Request ${refs[0]}` : count(refs.length, 'source')}</button>}
      </div>
    </div>
  )
}
