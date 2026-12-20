// Runs every test a second time, on the engine the app ships with: JavaScriptCore, macOS's SQLite and native/*.swift instead of Node.
import { spawnSync } from 'node:child_process'
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { native, root, script } from './build.mjs'

const out = join(root, 'out/test-native')
mkdirSync(out, { recursive: true })
const only = process.argv.slice(2)
const files = readdirSync(join(root, 'tests')).filter((f) => f.endsWith('.test.ts') && (!only.length || only.some((o) => f.includes(o))))
// Each file registers its tests while it is imported, under its own name.
const entry = join(out, 'entry.ts')
writeFileSync(entry, `import { runAll } from ${JSON.stringify(join(root, 'tests/native/vitest.ts'))}\n${files.map((f) => `import ${JSON.stringify(join(root, 'tests', f))}`).join('\n')}\nvoid runAll()\n`)

const tests = {
  name: 'buildlog-tests', enforce: 'pre',
  transform(code, id) {
    if (!id.startsWith(join(root, 'tests')) || !id.endsWith('.ts')) return
    const here = JSON.stringify(join(root, 'tests'))
    const text = code.replaceAll('import.meta.dirname', here)
    if (!id.endsWith('.test.ts')) return text
    // Imports stay at the top; the rest goes inside the file's own group.
    const lines = text.split('\n')
    const last = lines.findLastIndex((l) => /^(import .*|\} from '.*)$/.test(l))
    return [...lines.slice(0, last + 1), "import { file as __file } from 'vitest'", `__file(${JSON.stringify(id.slice(root.length + 7))}, () => {`, ...lines.slice(last + 1), '})'].join('\n')
  },
}
await Promise.all([
  script(entry, out, 'tests.js', { minify: false, plugins: [tests], alias: { vitest: join(root, 'tests/native/vitest.ts'), 'node:fs': join(root, 'tests/native/fs.ts') } }),
  Promise.resolve().then(() => native(process.arch, join(out, 'run'), { files: [join(root, 'tests/native/main.swift')] })),
])
const { status } = spawnSync(join(out, 'run'), [join(out, 'tests.js')], { stdio: 'inherit' })
process.exit(status ?? 1)
