/// <reference types="vite/client" />
import type { BuildlogApi } from '@shared/types'

declare global {
  interface Window {
    buildlog: BuildlogApi
  }
  const __DIALKIT__: boolean
}
