// Builds the three parts of Buildlog: the page, the TypeScript that runs behind it, and the native app around both.
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { build } from 'vite'

export const root = resolve(import.meta.dirname, '..')
const at = (...parts) => join(root, ...parts)
export const { version } = JSON.parse(readFileSync(at('package.json'), 'utf8'))
/** Tailwind's colours and the page's scroll effects need the WebKit that came with it. */
export const MACOS = '14.0'

const RUNTIME = ['fs', 'path', 'os', 'crypto', 'sqlite', 'child_process']

/** TypeScript to one plain script for JavaScriptCore, with `node:` modules replaced by src/runtime. */
export async function script(input, outDir, name, { runtime = true, minify = true, alias = {}, plugins = [] } = {}) {
  await build({
    configFile: false, logLevel: 'warn', root, publicDir: false,
    resolve: { alias: { '@shared': at('src/shared'), '@': at('src/renderer/src'), ...(runtime && Object.fromEntries(RUNTIME.map((m) => [`node:${m}`, at(`src/runtime/node-${m}.ts`)]))), ...alias } },
    plugins: [...plugins, ...(runtime ? [{ name: 'buildlog-runtime', enforce: 'pre', transform: (code, id) => (id === input ? `import ${JSON.stringify(at('src/runtime/globals.ts'))}\n${code}` : undefined) }] : [])],
    build: {
      outDir, emptyOutDir: false, target: 'safari17', minify, reportCompressedSize: false,
      lib: { entry: input, formats: ['iife'], name: '__entry', fileName: () => name },
    },
  })
}

export async function scripts(outDir = at('out/main'), options) {
  mkdirSync(outDir, { recursive: true })
  await Promise.all([
    script(at('src/main/index.ts'), outDir, 'index.js', options),
    script(at('src/main/sync/worker.ts'), outDir, 'sync-worker.js', options),
    script(at('src/preload/bridge.ts'), outDir, 'bridge.js', { ...options, runtime: false }),
  ])
}

/** Without this entitlement macOS runs JavaScriptCore without its compiler, which is many times slower. */
const sign = (path) => execFileSync('codesign', ['--force', '--sign', '-', '--entitlements', at('native/Buildlog.entitlements'), path], { stdio: 'ignore' })

export function native(arch = process.arch, out = at('out/native', arch, 'Buildlog'), { files = [], flags = [] } = {}) {
  mkdirSync(join(out, '..'), { recursive: true })
  const sources = readdirSync(at('native')).filter((f) => f.endsWith('.swift') && (!files.length || f !== 'main.swift' && f !== 'App.swift')).map((f) => at('native', f))
  execFileSync('xcrun', ['swiftc', '-O', '-wmo', '-swift-version', '5', '-target', `${arch === 'x64' ? 'x86_64' : 'arm64'}-apple-macos${MACOS}`, '-lsqlite3', '-Xlinker', '-dead_strip', ...flags, '-o', out, ...sources, ...files], { stdio: 'inherit' })
  execFileSync('strip', ['-x', out])
  sign(out)
  return out
}

/** build/icon.png in every size macOS asks for. Kept until the picture changes. */
function icon() {
  const icns = at('out/icon.icns')
  if (existsSync(icns)) return icns
  const set = at('out/icon.iconset')
  mkdirSync(set, { recursive: true })
  for (const size of [16, 32, 128, 256, 512]) {
    for (const scale of [1, 2]) execFileSync('sips', ['-z', size * scale, size * scale, at('build/icon.png'), '--out', join(set, `icon_${size}x${size}${scale === 2 ? '@2x' : ''}.png`)].map(String), { stdio: 'ignore' })
  }
  execFileSync('iconutil', ['-c', 'icns', set, '-o', icns])
  rmSync(set, { recursive: true })
  return icns
}

const plist = (values) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
${Object.entries(values).map(([key, value]) => `<key>${key}</key>${typeof value === 'boolean' ? `<${value}/>` : `<string>${value}</string>`}`).join('\n')}
</dict></plist>
`

/** Puts the parts together as Buildlog.app. Built next to its place and then moved there, so it is never half done. */
export function bundle(arch, folder) {
  const app = join(folder, 'Buildlog.app')
  const next = join(folder, '.Buildlog.app.new')
  const inside = (...parts) => join(next, 'Contents', ...parts)
  rmSync(next, { recursive: true, force: true })
  mkdirSync(inside('MacOS'), { recursive: true })
  mkdirSync(inside('Resources'))
  cpSync(at('out/native', arch, 'Buildlog'), inside('MacOS/Buildlog'))
  cpSync(at('out/main'), inside('Resources/main'), { recursive: true })
  cpSync(at('out/renderer'), inside('Resources/renderer'), { recursive: true })
  cpSync(icon(), inside('Resources/icon.icns'))
  cpSync(at('src/renderer/src/assets/allo/OFL.txt'), inside('Resources/OFL.txt'))
  cpSync(at('LICENSE'), inside('Resources/LICENSE'))
  writeFileSync(inside('Info.plist'), plist({
    CFBundleDevelopmentRegion: 'en', CFBundleDisplayName: 'Buildlog', CFBundleExecutable: 'Buildlog', CFBundleIconFile: 'icon.icns', CFBundleIdentifier: 'local.buildlog.app', CFBundleInfoDictionaryVersion: '6.0',
    CFBundleName: 'Buildlog', CFBundlePackageType: 'APPL', CFBundleShortVersionString: version, CFBundleVersion: version, LSApplicationCategoryType: 'public.app-category.developer-tools', LSMinimumSystemVersion: MACOS,
    NSHighResolutionCapable: true, NSPrincipalClass: 'NSApplication', NSSupportsAutomaticGraphicsSwitching: true,
  }))
  // Not signed with a paid account, as before. Apple Silicon only starts apps that are signed at least like this.
  sign(next)
  rmSync(app, { recursive: true, force: true })
  renameSync(next, app)
  return app
}

export async function everything(arches = [process.arch]) {
  rmSync(at('out/main'), { recursive: true, force: true })
  await Promise.all([build({ configFile: at('vite.renderer.ts'), logLevel: 'warn' }), scripts()])
  for (const arch of arches) native(arch)
}

if (import.meta.main) {
  const folder = process.argv[2]
  await everything()
  if (folder) console.log(bundle(process.arch, resolve(folder)))
}
