// Runs the app on Vite's dev server: changes to the page show at once. Changes behind it need a restart.
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { createServer } from 'vite'
import { bundle, everything, root } from './build.mjs'

const server = await createServer({ configFile: join(root, 'vite.renderer.ts') })
await server.listen()
await everything()
const app = spawn(join(bundle(process.arch, join(root, 'out/dev')), 'Contents/MacOS/Buildlog'), { stdio: 'inherit', env: { ...process.env, BUILDLOG_DEV_URL: server.resolvedUrls.local[0] } })
const stop = () => app.kill()
process.on('SIGINT', stop).on('SIGTERM', stop)
app.on('exit', async (code) => {
  await server.close()
  process.exit(code ?? 0)
})
