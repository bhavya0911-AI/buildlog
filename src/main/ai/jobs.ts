import { randomUUID } from 'node:crypto'
import { errorText } from '@shared/error'
import type { AiEstimate, AiEvent, SessionSummary } from '@shared/types'
import type { Store } from '../db'
import { askClaude, type AskOptions } from './claude-cli'
import { buildDigest, buildFocusedDigest } from './digest'
import { ASK_SYSTEM, DOC_SYSTEM, NOTES_SYSTEM, wrapHistory } from './prompts'

type Runner = (options: AskOptions) => Promise<{ text: string; model: string | null }>

/** Every run that sends history to Claude goes through here: documentation, questions and project stories. */
export class AiJobs {
  private readonly running = new Map<string, AbortController>()

  constructor(private readonly store: Store, private readonly workdir: string, readonly emit: (event: AiEvent) => void, private readonly runClaude: Runner = askClaude) {}

  estimate(session: SessionSummary): AiEstimate {
    const digest = buildDigest(this.store, session)
    return { characters: digest.characters, approxTokens: Math.round(digest.characters / 3.8), parts: digest.parts.length, redactions: digest.redactions }
  }

  cancel(jobId: string): void {
    this.running.get(jobId)?.abort()
  }

  cancelAll(): void {
    for (const controller of this.running.values()) controller.abort()
  }

  claude(options: Omit<AskOptions, 'workdir'>): Promise<{ text: string; model: string | null }> {
    return this.runClaude({ ...options, workdir: this.workdir })
  }

  async job(jobId: string, work: (signal: AbortSignal) => Promise<string>): Promise<void> {
    const controller = new AbortController()
    this.running.set(jobId, controller)
    try {
      this.emit({ jobId, type: 'done', markdown: await work(controller.signal) })
    } catch (error) {
      if (controller.signal.aborted) this.emit({ jobId, type: 'cancelled' })
      else this.emit({ jobId, type: 'error', message: errorText(error) })
    } finally {
      this.running.delete(jobId)
    }
  }

  document(session: SessionSummary, jobId: string): Promise<void> {
    return this.job(jobId, async (signal) => {
      const { parts } = buildDigest(this.store, session)
      const entryCount = this.store.entries(session.id).length
      let history = parts[0] ?? ''
      if (parts.length > 1) {
        const notes: string[] = []
        for (const [index, part] of parts.entries()) {
          this.emit({ jobId, type: 'status', message: `Reading part ${index + 1} of ${parts.length}` })
          const { text } = await this.runClaude({ system: NOTES_SYSTEM, input: wrapHistory(part, session.agent), workdir: this.workdir, signal, onText: () => {} })
          notes.push(`<notes part="${index + 1}">\n${text}\n</notes>`)
        }
        history = `Session: ${session.title}\nProject: ${session.projectName}\n\n${notes.join('\n\n')}`
      }
      this.emit({ jobId, type: 'status', message: 'Writing the documentation' })
      const input = `${wrapHistory(history, session.agent)}\n\nWrite the complete documentation for this session.`
      const { text, model } = await this.runClaude({ system: DOC_SYSTEM, input, workdir: this.workdir, signal, onText: (t) => this.emit({ jobId, type: 'text', text: t }) })
      const markdown = text.replace(/^```(?:markdown|md)?\n([\s\S]*)\n```$/, '$1')
      this.store.saveDoc({ sessionId: session.id, markdown, createdAt: Date.now(), model, entryCount })
      return markdown
    })
  }

  ask(session: SessionSummary, question: string, jobId: string): Promise<void> {
    return this.job(jobId, async (signal) => {
      const earlier = this.store.questions(session.id).slice(-4).map((q) => `Q: ${q.question}\nA: ${q.answer}`).join('\n\n')
      const input = [wrapHistory(buildFocusedDigest(this.store, session, question), session.agent), earlier && `<earlier_questions>\n${earlier}\n</earlier_questions>`, `<question>\n${question}\n</question>`].filter(Boolean).join('\n\n')
      const { text } = await this.runClaude({ system: ASK_SYSTEM, input, workdir: this.workdir, signal, onText: (t) => this.emit({ jobId, type: 'text', text: t }) })
      this.store.saveQuestion({ id: randomUUID(), sessionId: session.id, question, answer: text, createdAt: Date.now() })
      return text
    })
  }
}
