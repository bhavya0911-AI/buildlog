import { join } from 'node:path'
import { put } from './home'
import { FakeTranscript } from './transcript'

export const POTLUCK = '/work/potluck'
const id = (n: number) => `${String(n).repeat(8)}-0000-4000-8000-00000000000${n}`
/** A step is a file to write, an edit (`path: before => after`), a command with its result, or anything else a transcript can do. */
type Step = [path: string, content: string] | [path: string, before: string, after: string] | ((t: FakeTranscript) => unknown)
const run = (command: string, output: string, error = false) => (t: FakeTranscript) => t.bash(command, output, { error, description: command })
const [APP, DATE, OVERVIEW, DRAG] = ['App.tsx', 'dinner.ts', 'Overview.tsx', 'drag.tsx'] as const

function session(n: number, title: string, at: string, requests: [ask: string, say: string, ...work: Step[]][], cwd = POTLUCK): FakeTranscript {
  const t = new FakeTranscript(id(n), cwd, at).title(title)
  for (const [ask, say, ...work] of requests) {
    t.ask(ask)
    for (const step of work) {
      if (typeof step === 'function') step(t)
      else if (step.length === 2) t.write(`${POTLUCK}/src/${step[0]}`, step[1])
      else t.edit(`${POTLUCK}/src/${step[0]}`, step[1], step[2])
    }
    t.say(say).wait(600)
  }
  return t
}
const layout = (t: FakeTranscript) => t.call('AskUserQuestion', { questions: [{ question: 'How should the overview be arranged?', header: 'Layout', multiSelect: false, options: [
  { label: 'Tabs', description: 'One panel at a time' }, { label: 'Collapsible panels', description: 'Keep all four panels, closed by default' }, { label: 'One list', description: 'A single list by category. No chart' },
] }] }, { output: 'Answered', data: { answers: { 'How should the overview be arranged?': 'One list' } } })

/** An invented project with a known history: five sessions, a fork that repeats the first, a session in a subfolder and an unrelated project. */
export function savePotluck(root: string): { sessions: FakeTranscript[] } {
  const sessions = [
    session(1, 'First version of Potluck', '2026-03-02T09:00:00Z', [
      ['Nobody knows who brings what to our dinners. We ended up with four salads last time. I want a small web page where people write down what they bring.',
        "The first version works: you create a dinner, get a link, and anyone with the link can add a dish.\n\n- Added a create page and a dinner page\n- Dinners are stored in a small SQLite file on the server\n\nI'd suggest adding accounts next, with email login.",
        [APP, 'export const App = () => <main>Potluck</main>\n'], [DATE, 'export interface Dinner { date: string }\n'], run('npm run build', '✓ built in 640ms')],
      ["No accounts. My friends won't sign up for something to bring a salad. Let people just type their name.", 'People now type a name when they add a dish. Anyone with the link can still edit any dish, which is the trade-off of having no accounts.', [APP, '<main>Potluck</main>', '<main><NameField /></main>']],
      ['Is that safe? What stops a stranger from finding the link?', 'The link contains a random code, so it cannot be guessed in practice. This pattern is called a capability URL.'],
      ['ok good, that is new to me. keep it like that', 'Kept as it is. Nothing was changed.'],
    ]),
    session(2, 'Dinner page layout', '2026-03-04T18:30:00Z', [
      ['Add an overview for the host: who is coming, what they bring, what is missing, and a chart', 'The overview shows four panels: guests, dishes, missing categories and a bar chart.', [OVERVIEW, 'export const Overview = () => <Chart />\n']],
      ["This feels cluttered. I have to scroll past a chart to see what's missing. What are the options?", 'The overview is now one list grouped by category. Empty categories say “Nobody yet”. The chart and the separate panels are gone.', layout, [OVERVIEW, 'export const Overview = () => <CategoryList />\n']],
      ['much better. tabs would have hidden the missing stuff again', 'Agreed. The single list stays. Nothing was changed.'],
      ['Found a problem: the empty ones end up way below the fold. Put missing categories on top.', 'Categories nobody has signed up for now come first, followed by the rest.', [OVERVIEW, '<CategoryList />', '<CategoryList sort="missing-first" />']],
    ]),
    session(3, 'Wrong date on dinners', '2026-03-06T20:00:00Z', [
      ['Ana in Lisbon sees the dinner on the 13th but I set it to the 14th. fix', 'Fixed. Dates are now parsed as Date objects before they are shown. All 6 tests pass.', [DATE, 'date: string', 'date: Date'], run('npx vitest run', ' Tests  6 passed (6)')],
      ['Still wrong for Ana. Please actually find out why before changing anything', 'My first fix was wrong. A dinner date is now stored as a plain calendar day with no time. I reproduced the bug first, and that test passes now.',
        run('npx vitest run date', ' Tests  1 failed (1)', true), [DATE, 'date: Date', 'date: Day'], run('npx vitest run date', ' Tests  1 passed (1)')],
    ]),
    session(4, 'Drag and drop', '2026-03-09T19:00:00Z', [
      ['Let people drag dishes between categories, would be fun', 'Dishes can be dragged between categories with a mouse or a finger. This adds the dnd-kit library.', run('npm install @dnd-kit/core', 'added 4 packages'), [DRAG, 'export const DraggableDish = () => null\n']],
      ["I can't scroll the list any more without grabbing a dish. Can you fix it with a delay?", 'A dish now has to be held for 250 ms before it starts to move, so scrolling works again.', [DRAG, '() => null', '() => <i data-delay="250" />']],
      ['Nobody would ever find out you can hold it. Take drag and drop out completely, a category dropdown is enough.', 'Drag and drop is gone, along with the library. Each dish has a category dropdown instead.',
        run(`rm ${POTLUCK}/src/${DRAG} && npm uninstall @dnd-kit/core`, 'removed 4 packages'), [OVERVIEW, 'sort="missing-first"', 'sort="missing-first" picker']],
    ]),
    session(5, 'Getting Potluck online', '2026-03-12T17:00:00Z', [
      ['Put it online', 'Potluck is online. The first deploy failed because the server had no place to write its database, so I added a 1 GB disk and deployed again.', run('fly deploy', 'Error: failed to open database file', true), run('fly volumes create data --size 1 && fly deploy', 'v2 deployed successfully')],
      ['Can it email people a reminder the day before?', 'It can, but it would mean collecting email addresses. An alternative is a reminder text the host copies into the group chat.'],
      ["Right, no emails then. The copy text idea is good, but let's do it another time.", 'Noted. Reminders are not built. Nothing was changed.'],
    ]),
  ]
  const fork = session(6, 'First version of Potluck (fork)', '2026-03-02T11:00:00Z', [])
  fork.records.push({ type: 'derived-from', sessionId: id(6), sessions: [{ id: id(1), via: 'fork' }] }, ...sessions[0]!.records.filter((r) => r.uuid).map((r) => ({ ...r, sessionId: id(6) })))
  const inside = session(7, 'Server disk check', '2026-03-12T19:00:00Z', [['How much of the disk does the database use?', 'About 40 KB of the 1 GB disk.']], `${POTLUCK}/server`)
  const unrelated = session(8, 'Tax spreadsheet', '2026-03-05T10:00:00Z', [['Add up the travel receipts', 'The travel receipts add up to 412 euros.']], '/work/taxes')
  for (const t of [...sessions, fork, inside, unrelated]) t.save(root)

  // Everything typed, including a session whose transcript is gone.
  const typed = [[id(1), POTLUCK, 'known session'], [id(9), POTLUCK, 'try a name for the app'], [id(9).replace('9', '0'), POTLUCK, '/exit'], [id(0), '/work/taxes', 'other project']]
  put(join(root, 'history.jsonl'), typed.map(([sessionId, project, display]) => `${JSON.stringify({ display, timestamp: Date.parse('2026-03-01T21:00:00Z'), project, sessionId })}\n`).join(''))
  return { sessions }
}
