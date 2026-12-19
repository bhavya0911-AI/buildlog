import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Store } from '../src/main/db'
import { SyncEngine } from '../src/main/sync/engine'
import { hasLastingEffect, inferFileOps, isRoutine } from '../src/main/transcript/commands'
import { whatsNew } from '../src/main/whats-new'
import { FakeTranscript, tempDir } from './transcript'

const CWD = '/work/shop'
const TMP = '/private/tmp/claude/scratchpad'

describe('what counts as a lasting change', () => {
  const lasting = (command: string) => hasLastingEffect(command, CWD)

  it('does not count looking things up, tests or builds', () => {
    for (const command of [
      'A=/Applications/Shop.app; du -sh $A; U="$HOME/Library/Application Support"; ls -lh "$U/Shop/shop.db"*',
      'cd src; cat a.ts; f=$(grep -rlE "\'refactor\'|\'feature\'" main | head -3); echo $f 2>/dev/null',
      "python3 - <<'E'\nimport sqlite3\nprint(open('src/a.ts').read())\nE",
      'npm test > /dev/null 2>&1; npm run build',
      'sqlite3 shop.db "select * from dishes"',
      `echo 'export default async () => { run() }' > ${TMP}/ok.mjs`,
    ]) expect(lasting(command), command).toBe(false)
  })

  it('does not count throwaway work in a temporary folder', () => {
    for (const command of [
      `S=${TMP}; mkdir -p $S/try && cd $S/try; npm i left-pad; cat > demo.mjs <<'E'\nconsole.log(1)\nE\nnode demo.mjs`,
      `S=${TMP}; ditto -c -k Shop.app $S/size.zip && ls -lh $S/size.zip; rm $S/size.zip`,
      `python3 - <<'E'\nopen('${TMP}/b.mjs','w').write(open('${TMP}/a.mjs').read())\nE`,
      `cd "${TMP}" && git init && git commit -m test`,
    ]) expect(lasting(command), command).toBe(false)
  })

  it('counts saving files, installing, committing and deploying', () => {
    for (const command of [
      `S=${TMP}; python3 - <<'E'\np='src/a.css'; s=open(p).read()\nopen(p,'w').write(s)\nE`,
      "sed -i '' 's/a/b/' src/a.ts", 'echo hi >> notes.md', 'npm install zod', 'git add -A && git commit -m "Save"', 'vercel --prod',
      'D=dist/Shop.app; ditto $D /Applications/Shop.app', 'rm src/old.ts',
    ]) expect(lasting(command), command).toBe(true)
  })

  it('knows which folder a file was written in', () => {
    const paths = (command: string) => inferFileOps(command, CWD).map((op) => op.path)
    expect(paths(`S=${TMP}; cd $S; cat > demo.mjs <<'E'\n1\nE\ncd ${CWD}/src; touch a.ts`)).toEqual([`${TMP}/demo.mjs`, `${CWD}/src/a.ts`])
    expect(paths('mv /Applications/.Shop-new.app /Applications/Shop.app')).toEqual([])
    expect(isRoutine('P="/My Files"; n=$(ls "$P" | wc -l); echo $n')).toBe(true)
  })
})

describe('labels', () => {
  let dir: string
  let store: Store
  let engine: SyncEngine
  beforeEach(() => {
    dir = tempDir()
    store = new Store(join(dir, 'buildlog.db'))
    engine = new SyncEngine(store, { home: dir, env: {}, autoSync: false })
  })
  afterEach(() => {
    engine.stop()
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })

  it('files an answer under discussion, however much it sounds like a change', async () => {
    const t = new FakeTranscript()
    t.ask('what is the total size of this app at the latest build')
    t.bash('A=/Applications/Shop.app; du -sh $A; codesign -dv $A')
    t.say('The app is 262 MB. Shop itself is only 4.3 MB of that, with the new themes and the added font included. It now works on any Mac with an Apple chip.')
    t.ask('show me a preview of a new theme')
    t.bash(`cd ${TMP}; cat > theme.mjs <<'E'\nexport default 1\nE\nnode theme.mjs`)
    t.say('I built a preview of the new theme. Nothing in your project was changed.')
    t.ask('yes, build it')
    t.bash("python3 - <<'E'\np='src/theme.css'\nopen(p,'w').write('x')\nE")
    t.say('The new theme is built and added to Settings.')
    t.ask('yes, install it')
    t.bash('ditto dist/Shop.app /Applications/Shop.app')
    t.say('The new Shop is installed, and it now has the new theme you can use from Settings.')
    t.save(join(dir, '.claude'))
    await engine.scan()
    const project = store.projects()[0]!
    const entries = store.entries(project.sessions[0]!.id, false)
    expect(entries.map((e) => e.types)).toEqual([['discussion'], ['discussion'], ['feature'], ['config']])
    expect(entries.map((e) => e.label)).toEqual(['discussion', 'discussion', 'design', 'other'])
    expect(entries[1]!.fileCount).toBe(0)
    expect(whatsNew(store, project).map((c) => c.text)).toEqual(['The new theme'])
  })

  it('gives each request one label, the same as in What is new', async () => {
    const t = new FakeTranscript()
    const changed = (ask: string, file: string, say: string, command?: string) => {
      t.ask(ask)
      t.write(`${CWD}/${file}`, `${file}\n`)
      if (command) t.bash(command)
      t.say(say)
    }
    changed('Add a cart and deploy it', 'src/cart.ts', 'You can now add things to a cart. The site is deployed.', 'vercel --prod')
    changed('fix the empty cart', 'src/cart2.ts', 'The cart no longer shows empty rows.')
    changed('yes, use it', 'src/font.css', 'Shop now uses Allo for its text, with Commit Mono still used for code.')
    changed('write a readme', 'README.md', 'The readme now explains the cart.')
    changed('add tests', 'tests/cart.test.ts', 'Added new tests for the cart.')
    t.ask('commit and deploy')
    t.bash('git commit -am "Cart" && vercel --prod')
    t.say('The new cart is live.')
    t.ask('what should we add next?')
    t.say('You could add a wishlist.')
    t.save(join(dir, '.claude'))
    await engine.scan()
    const project = store.projects()[0]!
    const entries = store.entries(project.sessions[0]!.id, false)
    expect(entries.map((e) => e.label)).toEqual(['new', 'fixed', 'design', 'other', 'other', 'other', 'discussion'])
    const news = whatsNew(store, project)
    expect(news).toHaveLength(3)
    for (const change of news) expect(change.kind).toBe(entries.find((e) => e.id === change.entryId)!.label)
  })
})
