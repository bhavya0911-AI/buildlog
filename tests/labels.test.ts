import { describe, expect, it } from 'vitest'
import { hasLastingEffect, inferFileOps, isRoutine } from '../src/main/transcript/commands'
import { whatsNew } from '../src/main/whats-new'
import { load, project, store, useHome } from './home'
import { FakeTranscript } from './transcript'

const CWD = '/work/shop'
const TMP = '/private/tmp/claude/scratchpad'
useHome()

describe('what counts as a lasting change', () => {
  const cases: [string, boolean, string[]][] = [
    ['looking things up, tests and builds do not', false, [
      'A=/Applications/Shop.app; du -sh $A; U="$HOME/Library/Application Support"; ls -lh "$U/Shop/shop.db"*',
      'cd src; cat a.ts; f=$(grep -rlE "\'refactor\'|\'feature\'" main | head -3); echo $f 2>/dev/null',
      "python3 - <<'E'\nimport sqlite3\nprint(open('src/a.ts').read())\nE",
      'npm test > /dev/null 2>&1; npm run build', 'sqlite3 shop.db "select * from dishes"',
    ]],
    ['throwaway work in a temporary folder does not', false, [
      `echo 'export default async () => { run() }' > ${TMP}/ok.mjs`,
      `S=${TMP}; mkdir -p $S/try && cd $S/try; npm i left-pad; cat > demo.mjs <<'E'\nconsole.log(1)\nE\nnode demo.mjs`,
      `S=${TMP}; ditto -c -k Shop.app $S/size.zip && ls -lh $S/size.zip; rm $S/size.zip`,
      `python3 - <<'E'\nopen('${TMP}/b.mjs','w').write(open('${TMP}/a.mjs').read())\nE`,
      `cd "${TMP}" && git init && git commit -m test`,
    ]],
    ['saving files, installing, committing and deploying do', true, [
      `S=${TMP}; python3 - <<'E'\np='src/a.css'; s=open(p).read()\nopen(p,'w').write(s)\nE`,
      "sed -i '' 's/a/b/' src/a.ts", 'echo hi >> notes.md', 'npm install zod', 'git add -A && git commit -m "Save"', 'vercel --prod',
      'D=dist/Shop.app; ditto $D /Applications/Shop.app', 'rm src/old.ts',
    ]],
  ]
  for (const [name, lasting, commands] of cases) it(name, () => {
    for (const command of commands) expect(hasLastingEffect(command, CWD), command).toBe(lasting)
  })

  it('knows which folder a file was written in', () => {
    const paths = (command: string) => inferFileOps(command, CWD).map((op) => op.path)
    expect(paths(`S=${TMP}; cd $S; cat > demo.mjs <<'E'\n1\nE\ncd ${CWD}/src; touch a.ts`)).toEqual([`${TMP}/demo.mjs`, `${CWD}/src/a.ts`])
    expect(paths('mv /Applications/.Shop-new.app /Applications/Shop.app')).toEqual([])
    expect(isRoutine('P="/My Files"; n=$(ls "$P" | wc -l); echo $n')).toBe(true)
  })
})

/** Each request: what was asked, the command run or file written, the reply, and the label it should get. */
async function label(requests: [ask: string, work: string[], say: string, label: string][]) {
  const t = new FakeTranscript()
  for (const [ask, work, say] of requests) {
    t.ask(ask)
    for (const step of work) if (step.startsWith('+')) t.write(`${CWD}/${step.slice(1)}`, `${step}\n`); else t.bash(step)
    t.say(say)
  }
  await load(t)
  const entries = store.entries(t.sessionId, false)
  expect(entries.map((e) => e.label)).toEqual(requests.map((r) => r[3]))
  return { entries, news: whatsNew(store, project(CWD)) }
}

it('files an answer under discussion, however much it sounds like a change', async () => {
  const { entries, news } = await label([
    ['what is the total size of this app at the latest build', ['A=/Applications/Shop.app; du -sh $A; codesign -dv $A'], 'The app is 262 MB. Shop itself is only 4.3 MB of that, with the new themes and the added font included. It now works on any Mac with an Apple chip.', 'discussion'],
    ['show me a preview of a new theme', [`cd ${TMP}; cat > theme.mjs <<'E'\nexport default 1\nE\nnode theme.mjs`], 'I built a preview of the new theme. Nothing in your project was changed.', 'discussion'],
    ['yes, build it', ["python3 - <<'E'\np='src/theme.css'\nopen(p,'w').write('x')\nE"], 'The new theme is built and added to Settings.', 'design'],
    ['yes, install it', ['ditto dist/Shop.app /Applications/Shop.app'], 'The new Shop is installed, and it now has the new theme you can use from Settings.', 'other'],
  ])
  expect(entries.map((e) => e.types)).toEqual([['discussion'], ['discussion'], ['feature'], ['config']])
  expect(entries[1]!.fileCount).toBe(0)
  expect(news.map((c) => c.text)).toEqual(['The new theme'])
})

it('gives each request one label, the same as in What is new', async () => {
  const { entries, news } = await label([
    ['Add a cart and deploy it', ['+src/cart.ts', 'vercel --prod'], 'You can now add things to a cart. The site is deployed.', 'new'],
    ['fix the empty cart', ['+src/cart2.ts'], 'The cart no longer shows empty rows.', 'fixed'],
    ['yes, use it', ['+src/font.css'], 'Shop now uses Allo for its text, with Commit Mono still used for code.', 'design'],
    ['write a readme', ['+README.md'], 'The readme now explains the cart.', 'other'],
    ['add tests', ['+tests/cart.test.ts'], 'Added new tests for the cart.', 'other'],
    ['commit and deploy', ['git commit -am "Cart" && vercel --prod'], 'The new cart is live.', 'other'],
    ['what should we add next?', [], 'You could add a wishlist.', 'discussion'],
  ])
  expect(news.map((c) => [c.entryId, c.kind]).sort()).toEqual(entries.slice(0, 3).map((e) => [e.id, e.label]).sort())
})
