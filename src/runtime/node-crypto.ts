import { host } from './host'
export const randomUUID = (): string => host.uuid()
export const createHash = (algorithm: 'sha1' | 'sha256') => ({
  update: (data: string | Uint8Array) => ({ digest: (_format: 'hex'): string => host.hash(algorithm, data) }),
})
