import { useEffect, useState } from 'react'
import type { AgentId, ChatModel } from '@shared/chat'
import { getPref, setPref } from '@/lib/prefs'
import { errorText } from './use-ai-job'

const cache = new Map<AgentId, { models: ChatModel[]; at: number }>()

export function useProvider(agent: AgentId, sessionId?: string) {
  const [attempt, retry] = useState(0)
  const [result, setResult] = useState<{ agent: AgentId; error?: string; models: ChatModel[] }>()
  const [picked, pick] = useState('')
  const key = 'model-' + (sessionId ?? agent)
  useEffect(() => {
    pick('')
    setResult(undefined)
    if (agent === 'claude') return
    const cached = cache.get(agent)
    if (cached && Date.now() - cached.at < 60000) {
      setResult({ agent, models: cached.models })
      return
    }
    let stopped = false
    window.buildlog.providerModels(agent).then((models) => {
      cache.set(agent, { models, at: Date.now() })
      if (!stopped) setResult({ agent, models })
    }, (e) => {
      if (!stopped) setResult({ agent, error: errorText(e), models: [] })
    })
    return () => { stopped = true }
  }, [agent, attempt])
  const models = result?.agent === agent ? result.models : []
  const saved = picked || getPref(key) || getPref('model-' + agent)
  const model = models.find((m) => m.id === saved)?.id ?? models[0]?.id ?? ''
  return {
    models, model, loading: agent !== 'claude' && result?.agent !== agent,
    error: result?.agent === agent ? result.error : undefined,
    retry: () => retry(attempt + 1),
    select: (id: string) => { pick(id); setPref(key, id) },
  }
}
