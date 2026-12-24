import { useEffect, useState } from 'react'
import { PROVIDER_MODES, type AgentId, type ChatMode, type ChatModel, type ChatOptions } from '@shared/chat'
import type { ProviderStatus } from '@shared/types'
import { getPref, setPref } from '@/lib/prefs'
import { errorText } from '@/lib/notify'

const cache = new Map<AgentId, { models: ChatModel[]; at: number }>()

/** Older versions kept only the model's name. */
function saved(...keys: string[]): Partial<ChatOptions> | undefined {
  for (const raw of keys.map(getPref)) {
    if (!raw) continue
    if (!raw.startsWith('{')) return { model: raw }
    try { return JSON.parse(raw) } catch { /* not readable, so try the next one */ }
  }
}

export function useProvider(agent: AgentId, sessionId?: string, savedOptions?: ChatOptions, cachedModels?: ChatModel[]) {
  const [attempt, retry] = useState(0)
  const [result, setResult] = useState<{ agent: AgentId; error?: string; status?: ProviderStatus; models: ChatModel[] }>()
  const [picked, pick] = useState<Partial<ChatOptions>>({})
  const [connecting, setConnecting] = useState(false)
  const own = sessionId ?? agent

  useEffect(() => {
    pick({})
    if (agent === 'claude') {
      setResult(undefined)
      return
    }
    const seed = cache.get(agent)
    if (seed && Date.now() - seed.at < 60_000) {
      setResult({ agent, models: seed.models })
      return
    }
    setResult(cachedModels?.length ? { agent, models: cachedModels } : undefined)
    let stopped = false
    window.buildlog.providerModels(agent).then((models) => {
      cache.set(agent, { models, at: Date.now() })
      if (!stopped) setResult({ agent, models })
    }, async (e) => {
      const status = await window.buildlog.providerStatus(agent).catch(() => undefined)
      if (!stopped) setResult({ agent, error: errorText(e), status, models: [] })
    })
    return () => { stopped = true }
  }, [agent, attempt, cachedModels])

  const active = result?.agent === agent ? result : undefined
  const models = active?.models ?? cachedModels ?? []
  const stored = saved('opts-' + own, 'model-' + own, 'opts-' + agent, 'model-' + agent) ?? savedOptions
  const chosenModel = picked.model ?? stored?.model
  const modelObj = models.find((m) => m.id === chosenModel) ?? models.find((m) => m.isDefault) ?? models[0]
  const efforts = modelObj?.efforts
  const chosenEffort = picked.effort ?? stored?.effort ?? modelObj?.defaultEffort
  const effort = [chosenEffort, modelObj?.defaultEffort].find((id) => efforts?.some((e) => e.id === id)) ?? efforts?.[0]?.id
  const rawMode = (picked.mode ?? stored?.mode) as ChatMode | undefined
  // A saved mode from an older provider version must not grant write access.
  const mode: ChatMode = rawMode ? (PROVIDER_MODES[agent].some(([id]) => id === rawMode) ? rawMode : 'ask') : 'auto'
  const options: ChatOptions = { mode, model: modelObj?.id ?? '', ...(effort && { effort }) }

  const selectOptions = (next: ChatOptions) => {
    pick(next)
    setPref('opts-' + own, JSON.stringify(next))
    setPref('opts-' + agent, JSON.stringify(next))
  }
  const again = () => {
    cache.delete(agent)
    retry((n) => n + 1)
  }

  const connect = async () => {
    if (connecting || agent === 'claude') return
    setConnecting(true)
    try {
      const status = await window.buildlog.connectProvider(agent)
      if (status.state === 'ready') again()
      else setResult({ agent, error: status.message, status, models: [] })
    } catch (e) {
      setResult({ agent, error: errorText(e), models: [] })
    } finally {
      setConnecting(false)
    }
  }

  return {
    models, options, connecting, connect, retry: again, selectOptions,
    loading: agent !== 'claude' && !active && !models.length,
    error: active?.error,
    signedOut: active?.status?.state === 'signed-out',
  }
}
