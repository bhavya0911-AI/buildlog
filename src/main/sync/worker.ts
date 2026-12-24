import { errorText } from '@shared/error'
import { Store } from '../db'
import { SyncEngine, type EngineOptions } from './engine'

export type WorkerRequest =
  | { type: 'start'; database: string; options: Partial<EngineOptions> }
  | { type: 'scan'; force?: string[]; id: number }
  | { type: 'configure'; options: Partial<EngineOptions> }
  | { type: 'stop' }

// This file runs in an engine of its own, so reading a long transcript never holds up the window.
const scope = globalThis as unknown as { __host: { post(message: string): void }; __message: (message: string) => void }
const tell = (message: unknown) => scope.__host.post(JSON.stringify(message))
const failed = (error: unknown) => tell({ type: 'failed', message: errorText(error) })

let store: Store
let engine: SyncEngine

scope.__message = (text) => {
  const message = JSON.parse(text) as WorkerRequest
  if (message.type === 'start') {
    store = new Store(message.database)
    engine = new SyncEngine(store, {
      ...message.options,
      onStatus: (status) => tell({ type: 'status', status }),
      onChanged: (sessionIds) => tell({ type: 'changed', sessionIds }),
    })
    engine.start().catch(failed)
  } else if (message.type === 'scan') engine.scan(message.force).then(() => tell({ type: 'scanned', id: message.id }), failed)
  else if (message.type === 'configure') engine.configure(message.options).catch(failed)
  else {
    engine.stop()
    store.close()
  }
}
