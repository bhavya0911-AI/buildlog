import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { FakeTranscript } from './transcript'

export const POTLUCK = '/work/potluck'
const id = (n: number) => `${String(n).repeat(8)}-0000-4000-8000-00000000000${n}`
const start = (n: number, title: string, when: string, cwd = POTLUCK) => new FakeTranscript(id(n), cwd, when).title(title)

/**
 * An invented project with a known history, spread over five sessions:
 *  - the idea, a first version, and login turned down
 *  - a cluttered dashboard, three alternatives, two rejected, then a follow-up problem
 *  - a date bug that took two attempts
 *  - drag and drop, built and later removed
 *  - release, with reminders left unfinished
 * plus a fork that repeats the first session, a session in a subfolder, and an unrelated project.
 */
export function potluck(): { sessions: FakeTranscript[]; fork: FakeTranscript; inside: FakeTranscript; unrelated: FakeTranscript } {
  const one = start(1, 'First version of Potluck', '2026-03-02T09:00:00Z')
  one.ask("I keep organising dinners with friends in a group chat and nobody knows who is bringing what. We ended up with four salads last time. I want a small web page where I make a dinner, share a link, and people write down what they bring. Keep it really simple.")
  one.write(`${POTLUCK}/src/App.tsx`, 'export const App = () => <main>Potluck</main>\n')
  one.write(`${POTLUCK}/src/dinner.ts`, 'export interface Dinner { id: string; date: string; dishes: Dish[] }\n')
  one.bash('npm run build', '✓ built in 640ms', { description: 'Build the app' })
  one.say("The first version works: you create a dinner, get a link, and anyone with the link can add a dish.\n\n- Added a create page and a dinner page\n- Dinners are stored in a small SQLite file on the server\n\nI'd suggest adding accounts next, with email login, so each person can edit only their own dishes.")
  one.wait(900)
  one.ask("No accounts. My friends won't sign up for something to bring a salad. Let people just type their name.")
  one.edit(`${POTLUCK}/src/App.tsx`, '<main>Potluck</main>', '<main><NameField /></main>')
  one.say('People now type a name when they add a dish. The name is remembered in their browser. Anyone with the link can still edit any dish, which is the trade-off of having no accounts.')
  one.wait(600)
  one.ask('Is that safe? What stops a stranger from finding the link?')
  one.say('The link contains a random 20-character code, so it cannot be guessed in practice. Anyone who is sent the link can open it, though. This pattern is called a capability URL: holding the link is the permission.')
  one.wait(400)
  one.ask('ok good, that is new to me. keep it like that')
  one.say('Kept as it is. Nothing was changed.')

  const two = start(2, 'Dinner page layout', '2026-03-04T18:30:00Z')
  two.ask('Add an overview for the host: who is coming, what they bring, what is missing, and a chart of dishes per category')
  two.write(`${POTLUCK}/src/Overview.tsx`, 'export const Overview = () => <section><Chart /><Guests /><Dishes /><Missing /></section>\n')
  two.say('The overview shows four panels: guests, dishes, missing categories and a bar chart of dishes per category.')
  two.wait(500)
  two.ask("This feels cluttered. I open it on my phone and have to scroll past a chart to see what's missing, and that's the only thing I care about. What are the options?")
  two.call('AskUserQuestion', { questions: [{ question: 'How should the overview be arranged?', header: 'Layout', multiSelect: false, options: [
    { label: 'Tabs', description: 'One panel at a time, with tabs for guests, dishes, missing and chart' },
    { label: 'Collapsible panels', description: 'Keep all four panels, closed by default' },
    { label: 'One list', description: 'A single list by category, with empty categories marked as missing. No chart' },
  ] }] }, { output: 'Answered', data: { answers: { 'How should the overview be arranged?': 'One list' } } })
  two.write(`${POTLUCK}/src/Overview.tsx`, 'export const Overview = () => <CategoryList />\n')
  two.say('The overview is now one list grouped by category. Empty categories say “Nobody yet”. The chart and the separate panels are gone.')
  two.wait(300)
  two.ask('much better. tabs would have hidden the missing stuff again and collapsible is just clutter with extra taps')
  two.say('Agreed. The single list stays. Nothing was changed.')
  two.wait(1_200)
  two.ask('Found a problem: when a category has ten dishes the empty ones end up way below the fold. Put missing categories on top.')
  two.edit(`${POTLUCK}/src/Overview.tsx`, '<CategoryList />', '<CategoryList sort="missing-first" />')
  two.say('Categories nobody has signed up for now come first, followed by the rest.')

  const three = start(3, 'Wrong date on dinners', '2026-03-06T20:00:00Z')
  three.ask('Ana in Lisbon sees the dinner on the 13th but I set it to the 14th. fix')
  three.edit(`${POTLUCK}/src/dinner.ts`, 'date: string', 'date: Date')
  three.bash('npx vitest run', ' Tests  6 passed (6)', { description: 'Run the tests' })
  three.say('Fixed. Dates are now parsed as Date objects before they are shown. All 6 tests pass.')
  three.wait(1_800)
  three.ask('Still wrong for Ana. It says 13 March. Please actually find out why before changing anything')
  three.bash('TZ=Europe/Lisbon npx vitest run date', ' × shows the chosen day\n   Expected: 14 March  Received: 13 March\n Tests  1 failed (1)', { error: true, description: 'Reproduce the bug in the Lisbon time zone' })
  three.edit(`${POTLUCK}/src/dinner.ts`, 'date: Date', 'date: `${number}-${number}-${number}`')
  three.bash('TZ=Europe/Lisbon npx vitest run date', ' Tests  1 passed (1)', { description: 'Run the date test in the Lisbon time zone' })
  three.bash('npx vitest run', ' Tests  9 passed (9)', { description: 'Run all tests' })
  three.say('My first fix was wrong: it treated the symptom. The date was saved as midnight in your time zone, which is still the 13th in Lisbon. A dinner date is now stored as a plain calendar day with no time. I reproduced the bug with the time zone set to Lisbon first, and that test passes now, as do all 9.')

  const four = start(4, 'Drag and drop', '2026-03-09T19:00:00Z')
  four.ask('Let people drag dishes between categories, would be fun')
  four.bash('npm install @dnd-kit/core', 'added 4 packages', { description: 'Install the drag and drop library' })
  four.write(`${POTLUCK}/src/drag.tsx`, 'export const DraggableDish = () => null\n')
  four.say('Dishes can be dragged between categories with a mouse or a finger. This adds the dnd-kit library.')
  four.wait(2_400)
  four.ask("Tried it on my phone. I can't scroll the list any more without grabbing a dish. Can you fix it with a delay?")
  four.edit(`${POTLUCK}/src/drag.tsx`, 'DraggableDish = () => null', 'DraggableDish = () => <i data-delay="250" />')
  four.say('A dish now has to be held for 250 ms before it starts to move, so scrolling works again.')
  four.wait(900)
  four.ask('Scrolling works but nobody would ever find out you can hold it. Take drag and drop out completely, a category dropdown is enough.')
  four.bash(`rm ${POTLUCK}/src/drag.tsx && npm uninstall @dnd-kit/core`, 'removed 4 packages', { description: 'Remove drag and drop' })
  four.edit(`${POTLUCK}/src/Overview.tsx`, 'sort="missing-first"', 'sort="missing-first" picker')
  four.say('Drag and drop is gone, along with the library. Each dish has a category dropdown instead.')

  const five = start(5, 'Getting Potluck online', '2026-03-12T17:00:00Z')
  five.ask('Put it online')
  five.bash('fly deploy', 'Error: failed to open database file: read-only file system', { error: true, description: 'Deploy to Fly' })
  five.bash('fly volumes create data --size 1 && fly deploy', 'v2 deployed successfully', { description: 'Add a disk for the database and deploy again' })
  five.say('Potluck is online. The first deploy failed because the server had no place to write its database, so I added a 1 GB disk and deployed again.')
  five.wait(700)
  five.ask('Can it email people a reminder the day before?')
  five.say('It can, but it would mean collecting email addresses, which works against your choice to have no accounts. Two alternatives: a calendar file people can add themselves, or a reminder text the host copies into the group chat.')
  five.wait(500)
  five.ask("Right, no emails then. The copy text idea is good, but let's do it another time. I want to use it for a real dinner first.")
  five.say('Noted. Reminders are not built. Nothing was changed.')

  // A fork carries a copy of everything that came before it.
  const fork = new FakeTranscript(id(6), POTLUCK, '2026-03-02T11:00:00Z')
  fork.title('First version of Potluck (fork)')
  fork.records.push({ type: 'derived-from', sessionId: id(6), sessions: [{ id: id(1), via: 'fork' }] }, ...one.records.filter((r) => r.uuid).map((r) => ({ ...r, sessionId: id(6) })))

  const inside = start(7, 'Server disk check', '2026-03-12T19:00:00Z', `${POTLUCK}/server`)
  inside.ask('How much of the disk does the database use?')
  inside.say('About 40 KB of the 1 GB disk.')

  const unrelated = start(8, 'Tax spreadsheet', '2026-03-05T10:00:00Z', '/work/taxes')
  unrelated.ask('Add up the travel receipts')
  unrelated.say('The travel receipts add up to 412 euros.')
  return { sessions: [one, two, three, four, five], fork, inside, unrelated }
}

/** Writes the whole project, plus a prompt list that mentions one session whose transcript is gone. */
export function savePotluck(root: string): ReturnType<typeof potluck> {
  const all = potluck()
  for (const t of [...all.sessions, all.fork, all.inside, all.unrelated]) t.save(root)
  mkdirSync(root, { recursive: true })
  const line = (sessionId: string, project: string, display: string, at: string) => JSON.stringify({ display, pastedContents: {}, timestamp: Date.parse(at), project, sessionId })
  writeFileSync(join(root, 'history.jsonl'), [
    line(id(1), POTLUCK, 'known session', '2026-03-02T09:00:05Z'),
    line('99999999-0000-4000-8000-000000000009', POTLUCK, 'try a name for the app', '2026-03-01T21:00:00Z'),
    line('98989898-0000-4000-8000-000000000009', POTLUCK, '/exit', '2026-03-01T21:10:00Z'),
    line('97979797-0000-4000-8000-000000000009', '/work/taxes', 'other project', '2026-03-01T21:20:00Z'),
  ].join('\n') + '\n')
  return all
}
