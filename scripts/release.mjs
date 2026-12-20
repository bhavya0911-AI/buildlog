// Builds a .dmg and a .zip for each kind of Mac, in dist.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bundle, everything, root, version } from './build.mjs'

const arches = ['arm64', 'x64']
await everything(arches)
for (const arch of arches) {
  const folder = mkdtempSync(join(tmpdir(), 'buildlog-release-'))
  const name = join(root, 'dist', `Buildlog-${version}-${arch}`)
  mkdirSync(join(root, 'dist'), { recursive: true })
  const app = bundle(arch, folder)
  rmSync(`${name}.zip`, { force: true })
  execFileSync('ditto', ['-c', '-k', '--keepParent', app, `${name}.zip`])
  symlinkSync('/Applications', join(folder, 'Applications'))
  execFileSync('hdiutil', ['create', '-quiet', '-ov', '-volname', 'Buildlog', '-srcfolder', folder, '-format', 'ULFO', `${name}.dmg`])
  rmSync(folder, { recursive: true })
  console.log(`${name}.zip\n${name}.dmg`)
}
