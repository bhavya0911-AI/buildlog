import { parentPort, workerData } from 'node:worker_threads'
import { Store } from '../db'
import { SyncEngine, type EngineOptions } from './engine'

export type WorkerRequest = { type: 'scan'; force?: string[]; id: number } | { type: 'configure'; options: Partial<EngineOptions> } | { type: 'stop' }

const port = parentPort!
const store = new Store(workerData.database as string)
const engine = new SyncEngine(store, {
  ...(workerData.options as EngineOptions),
  onStatus: (status) => port.postMessage({ type: 'status', status }),
  onChanged: (sessionIds) => port.postMessage({ type: 'changed', sessionIds }),
})

port.on('message', (message: WorkerRequest) => {
  if (message.type === 'scan') void engine.scan(message.force).then(() => port.postMessage({ type: 'scanned', id: message.id }))
  else if (message.type === 'configure') void engine.configure(message.options)
  else {
    engine.stop()
    store.close()
    port.close()
  }
})

void engine.start()
