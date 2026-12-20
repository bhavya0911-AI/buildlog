import { resolve } from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

/** Only bundled code runs, and the page can talk to nothing but itself. The dev server needs a looser rule. */
const contentSecurityPolicy = (): Plugin => ({
  name: 'buildlog-csp',
  transformIndexHtml: (_html, context) => {
    const policy = context.server
      ? "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self' ws:; img-src 'self' data:; font-src 'self' data:"
      : "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; base-uri 'none'; form-action 'none'"
    return [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: policy }, injectTo: 'head-prepend' }]
  },
})

// DialKit is a design-time aid. It is only bundled by "npm run dev:dial".
const dials = process.env.BUILDLOG_DIALS === '1' && process.env.NODE_ENV !== 'production'

export default defineConfig({
  root: resolve(import.meta.dirname, 'src/renderer'),
  base: './',
  resolve: { alias: { '@': resolve(import.meta.dirname, 'src/renderer/src'), '@shared': resolve(import.meta.dirname, 'src/shared') } },
  plugins: [react(), tailwindcss(), contentSecurityPolicy()],
  define: { __DIALKIT__: JSON.stringify(dials) },
  build: {
    outDir: resolve(import.meta.dirname, 'out/renderer'), emptyOutDir: true, target: 'safari17', modulePreload: { polyfill: false }, reportCompressedSize: false,
    // One file per lazy view. Inlined images would be kept in memory twice.
    assetsInlineLimit: 0,
  },
})
