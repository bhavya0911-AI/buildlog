import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { classifyChangeKind, forgetNews, parseGitLog, projectNews, syncProjectNews } from '../src/main/project-news'
import { headline, read, whatsNew } from '../src/main/whats-new'
import { dir, engine, load, project, put, root, store, useHome } from './home'
import { POTLUCK, savePotluck } from './potluck'
import { FakeTranscript } from './transcript'

useHome()
const SHOP = '/work/shop'
const session = (n: number, cwd = SHOP, at?: string) => new FakeTranscript(`${String(n).padStart(8, '0')}-0000-4000-8000-000000000001`, cwd, at)
const lines = (path = SHOP) => whatsNew(store, project(path)).map((c) => `${c.kind}: ${c.text}`)

describe('what is new', () => {
  it('lists what changed across sessions, newest first, with a fork counted once', async () => {
    savePotluck(root)
    await engine.scan()
    const all = lines(POTLUCK)
    for (const line of ['removed: Drag and drop is gone, along with the library', 'fixed: Dates are now parsed as Date objects before they are shown', 'new: People now type a name when they add a dish']) expect(all).toContain(line)
    expect(all.join('\n')).not.toMatch(/Nothing was changed|capability URL|Reminders|online|deploy|tests pass/)
    expect(new Set(all).size).toBe(all.length)
  })

  it('leaves out questions, publishing, notes, tests, setup and the request Claude is still on', async () => {
    const t = session(1, SHOP, new Date().toISOString())
    const memory = '/work/.claude/projects/-work-shop/memory'
    const work: [ask: string, do_: () => unknown, say: string][] = [
      ['What does this app do?', () => t.bash('A="/My Files"; du -sh "$A"; cat vercel.json'), 'It is a shop. It now has new features.'],
      ['Add a cart', () => t.write(`${SHOP}/src/cart.ts`, 'export const cart = []\n'), 'Done. The shop now has a cart. Nothing is committed.'],
      ['commit this', () => t.bash('git commit -am "Add a cart"', '[main abc1234] Add a cart'), 'Committed. The new cart is saved.'],
      ['publish it', () => t.bash('vercel --prod'), 'The new cart is now on the live site.'],
      ['add to memory that I like short answers', () => [t.write(`${memory}/short.md`, 'Short answers\n'), t.bash(`cd ${memory} && cat >> MEMORY.md <<'E'\n- short\nE`)], "I've saved a new note. No project files changed."],
      ['add tests', () => t.write(`${SHOP}/tests/cart.test.ts`, 'test()\n'), 'Added new tests for the cart.'],
    ]
    for (const [ask, act, say] of work) {
      t.ask(ask)
      act()
      t.say(say)
    }
    t.ask('Add a wishlist')
    t.write(`${SHOP}/src/wishlist.ts`, 'export const wishlist = []\n')
    await load(t)
    expect(lines()).toEqual(['new: The shop now has a cart'])
  })

  it('only calls the start of a project its first version, and keeps a feature published in the same request', async () => {
    const work = (n: number, cwd: string, files: number, ask: string, say: string, command?: string) => {
      const t = session(n, cwd, `2026-03-0${n}T10:00:00Z`)
      t.ask(ask)
      for (let i = 0; i < files; i++) t.write(`${cwd}/src/${n}-${i}.ts`, `${i}\n`)
      if (command) t.bash(command)
      return t.say(say)
    }
    const cart = ['Add a cart', 'You can now add things to a cart.'] as const
    await load(work(2, SHOP, 12, 'Build a shop', 'It all works.'), work(5, SHOP, 12, ...cart), work(6, '/work/quiet', 0, 'What is in here?', 'Nothing yet.'), work(7, '/work/live', 1, `${cart[0]} and deploy it`, `The shop is deployed. ${cart[1]}`, 'vercel --prod'))
    expect(lines()).toEqual(['new: You can now add things to a cart', 'new: The first version of shop'])
    expect([lines('/work/live'), lines('/work/quiet')]).toEqual([['new: You can now add things to a cart'], []])
  })

  it('puts the points of a reply under the change', async () => {
    const t = session(4)
    t.ask('Animate the cart')
    t.write(`${SHOP}/src/cart.css`, '.cart {}\n')
    await load(t.say('All three animations are built and running at http://localhost:5199.\n\n| # | What moves | What to look for |\n| --- | --- | --- |\n| 1 | Opening the cart | It slides in from the right. |\n\n**More**\n- **Badge:** the number grows for a moment. I tested it twice.\n\n**What I checked**\n- The build is quick and it all works well.'))
    expect(whatsNew(store, project(SHOP))).toMatchObject([{ kind: 'design', text: 'Three animations', details: [{ title: 'Opening the cart', text: 'It slides in from the right.' }, { title: 'Badge', text: 'The number grows for a moment.' }] }])
    // Checking and what comes next are not news.
    expect(read('It is ready.\n\n**What changed**\n- **Tabs:** they share the same left edge.\n\n**Good to know**\n- Refresh the page before you start.\n\n**Next**\n- Add a search box to the page.').details).toEqual([{ title: 'Tabs', text: 'They share the same left edge.' }])
  })

  it('finds the line that says what is new, without where the work stands', () => {
    const cases: [said: string[], line: string | null][] = [
      [['You can now select several boards, on localhost:5199.', 'Both passed testing there.'], 'You can now select several boards'],
      [['Tiles and Daylight are built and working, but not installed yet.'], 'Tiles and Daylight'],
      [["I've added a new Dots style to the equaliser."], 'Added a new Dots style to the equaliser'],
      [['The Plan tab is now in your project, and a new version is built and tested.'], 'The Plan tab'],
      [['One general reader replaced 28 of the 30 site readers.', 'Two sites keep their own because they have no standard data.'], 'One general reader replaced 28 of the 30 site readers'],
      [['All seven animations are built.', 'One older issue turned up: undo can leave the canvas empty.'], 'Seven animations'],
      [['No project files changed.', 'Nothing is committed.', 'The second pull request is open.', 'All 98 tests pass.'], null],
    ]
    for (const [said, line] of cases) expect(headline(said, [])).toBe(line)
  })
})

describe('git commits and pull requests', () => {
  const run = (file: string, args: string[], cwd: string) => new Promise<string>((resolve, reject) => execFile(file, args, { cwd }, (err, stdout, stderr) => (err ? reject(new Error(stderr || err.message)) : resolve(stdout))))
  /** A repository with one commit for each message. */
  async function repository(name: string, ...messages: string[]) {
    const path = join(dir, name)
    put(join(path, 'app.ts'), '')
    const git = (...args: string[]) => run('git', ['-c', 'user.name=Test User', '-c', 'user.email=test@example.com', ...args], path)
    await git('init')
    const hashes: string[] = []
    for (const message of messages) {
      put(join(path, 'app.ts'), message)
      await git('add', '.')
      await git('commit', '-m', message)
      hashes.push((await git('rev-parse', 'HEAD')).trim())
    }
    return { path, hashes }
  }

  it('reads the log and sorts commits by kind', () => {
    const commits = parseGitLog([
      '\x1eabc123def456789\x1fabc123d\x1fAlice\x1f1770000100\x1ffix: prevent nested transaction crash (#4)\x1fAvoid starting a second SQLite transaction.\n\nCloses #4\x1d10\t2\tsrc/main/db.ts',
      '\x1e999888777666555\x1f9998887\x1fAlice\x1f1770000000\x1fAdapt limit rings and widgets for all themes\x1f\x1d25\t4\tsrc/renderer/src/themes.css',
    ].join('\n'))
    expect(commits).toMatchObject([{ shortHash: 'abc123d', kind: 'fixed', subject: 'fix: prevent nested transaction crash (#4)', additions: 10, deletions: 2, files: ['src/main/db.ts'], prNumbers: [4] }, { kind: 'design' }])
    expect(['Remove legacy electron builder config', 'Add unified Plans page with draft projects', 'Add login button', 'Speed up chart data loading'].map((title) => classifyChangeKind(title))).toEqual(['removed', 'new', 'new', 'new'])
  })

  it('groups commits under their pull request, links the session that made them, and remembers what it read', async () => {
    const [plans, comma] = ['Add unified Plans main page', 'Fix comma formatting to millions']
    const { path, hashes } = await repository('repo', plans, comma)
    const plain = session(10, '/work/plain')
    plain.ask('Add dark mode')
    plain.write('/work/plain/src/theme.css', '.dark {}\n')
    const work = session(11, path, new Date().toISOString())
    work.ask('Implement the Plans page and commit it')
    work.write(join(path, 'app.ts'), 'export const v = 1\n')
    work.bash(`git commit -m "${plans}"`, `[main ${hashes[0]!.slice(0, 7)}] ${plans}`)
    await load(plain.say('Added dark mode styling.'), work.say('Done.'))
    expect(await projectNews(store, project('/work/plain'))).toMatchObject({ mode: 'sessions', isGitRepo: false, changes: [{}] })

    const repo = project(path)
    const local = await projectNews(store, repo)
    expect(local).toMatchObject({ mode: 'git', prs: [], commits: [{ subject: comma }, { subject: plans, sessionId: work.sessionId }] })
    expect(local.commits[1]!.entryId).not.toBeNull()
    const when = '2026-12-20T10:00:00Z'
    const pr = {
      number: 4, title: 'Unified Plans', body: 'Implements the plans page.', state: 'OPEN', isDraft: false, url: 'https://github.com/example/repo/pull/4', author: { login: 'someone' }, headRefName: 'feature/plans', baseRefName: 'main',
      createdAt: when, updatedAt: when, mergedAt: null, mergeCommit: null, additions: 120, deletions: 15, changedFiles: 4, commits: [{ oid: hashes[0], messageHeadline: plans, messageBody: '', authoredDate: when, authors: [{ login: 'someone' }] }],
    }
    const synced = await syncProjectNews(store, repo, undefined, async (file, args, cwd) => (file === 'gh' ? JSON.stringify([pr]) : run(file, args, cwd)))
    expect(synced).toMatchObject({ prs: [{ number: 4, sessionId: work.sessionId, commits: [{ hash: hashes[0] }] }], commits: [{ subject: comma }] })

    // A log that cannot be read is an error, never an empty history. Pull requests are kept without asking GitHub again.
    forgetNews(repo.id)
    await expect(projectNews(store, repo, undefined, async (file, args, cwd) => {
      if (args[0] === 'log') throw new Error('timed out')
      return run(file, args, cwd)
    })).rejects.toThrow('The Git history could not be read. timed out')
    const cached = await projectNews(store, repo)
    expect(cached.prs).toHaveLength(1)
    expect(cached.fetchedAt).not.toBeNull()
  })

  it('says when GitHub could not be asked, and does not credit a session that only read the log', async () => {
    const { path, hashes } = await repository('repo-fail', 'Initial readme')
    const reader = session(12, path, new Date(Date.now() + 4 * 3_600_000).toISOString())
    reader.ask('inspect git log')
    reader.bash('git log -n 5', `${hashes[0]!.slice(0, 7)} Initial readme`)
    await load(reader.say('Checked.'))
    const news = await syncProjectNews(store, project(path), undefined, async (file, args, cwd) => {
      if (file === 'gh') throw new Error('gh auth login required')
      return run(file, args, cwd)
    })
    expect(news).toMatchObject({ fetchedAt: null, commits: [{ sessionId: null }] })
    expect(news.prError).not.toBeNull()
  })
})
