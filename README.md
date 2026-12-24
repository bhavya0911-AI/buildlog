<p align="center"><img src="docs/images/logo.png" width="128" height="128" alt="Buildlog logo"></p>

<h1 align="center">Buildlog</h1>

A development journal for your AI coding sessions. Buildlog reads the history that Claude Code, Antigravity and T3 Code already keep on your computer, adds the ChatGPT (Codex) chats you have in Buildlog itself, and turns each session into a timeline: what you asked, what the agent did, which files changed, and how it turned out.

Everything stays on your computer. Buildlog uploads nothing and needs no account of its own.

![All your sessions in one list](docs/images/sessions.png)

## What it does

- **[Timelines](#timelines).** Every request in a session or a whole project: what changed, the commands and results, and what is proven or inferred.
- **[Chat](#chat).** Start or continue work with Claude, Antigravity or ChatGPT, with the timeline beside it.
- **[Plans](#plans).** The open tasks of every project on one page, and one click to start work on them.
- **[Search](#search-and-export).** Your requests, the replies, files and commands of every session.
- **[Tokens and costs](#tokens-and-limits).** By hour or day, model, project and session, with an estimated price. T3 Code's usage is there too.
- **[Plan limits](#tokens-and-limits).** How much of each plan is used, in the sidebar and in the macOS menu bar.
- **[Documentation, answers and stories](#documentation-and-ask).** Written by Claude from the recorded history, with links to the requests behind them.
- **[What's new](#whats-new).** A project's commits, pull requests and changes in one list.

![Open tasks of every project on the Plans page](docs/images/plans.png)

![A session's timeline](docs/images/timeline.png)

![Tokens and estimated costs on the Usage page](docs/images/usage.png)

## Recent updates

**New**

- A **Plans** page (⌘L) that collects the open tasks of every project, and drafts for projects that have no folder yet.
- Chat with **Antigravity** and **ChatGPT (Codex)** as well as Claude, each with its own modes, models and reasoning levels.
- **T3 Code** threads and usage are imported.
- One **timeline for a whole project**, across all its sessions.
- **Plan limits** as rings in the sidebar and in the **menu bar**, also while the window is closed.
- **Estimated costs** in US dollars for each session, and usage by the hour.
- **What's new** reads commits from git, and pull requests with `gh`.
- You choose your **providers** on the first start, and in Settings.
- Buildlog is a **native Mac app** of about 3 MB. It no longer uses Electron.

**Faster and smaller**

| | Before | After |
| --- | --- | --- |
| Processor time for each live update | 88 ms | 49 ms |
| Processor use when idle | 0.96% | 0.42% |
| Reading the session list | 26 ms | 6 ms |
| Folders read in the same test run | 8,346 | 89 |

Measured on one Mac with the same made-up sessions. The app does the same with about 17% less code.

**Fixed**

- **Usage → T3 Code** showed the same chart for 7, 30 and 90 days. Each period now shows its own days, up to 90, as far back as T3 Code has records.

## Install on a Mac

Buildlog runs on macOS 14 or newer. It uses the web view that comes with macOS, so the app itself is only about 3 MB.

1. Open the [Releases page](https://github.com/shivendragt-design/buildlog/releases/latest).
2. Download the file for your Mac:
   - **Apple Silicon** (M1, M2, M3, M4 and newer): `Buildlog-<version>-arm64.dmg`
   - **Intel**: `Buildlog-<version>-x64.dmg`

   Not sure which one you have? Open the Apple menu, choose **About This Mac**, and look at **Chip** (Apple Silicon) or **Processor** (Intel).
3. Open the downloaded file and drag **Buildlog** into **Applications**.
4. Open Terminal (press ⌘ Space, type `Terminal`, press Return), paste this line and press Return:

   ```bash
   xattr -dr com.apple.quarantine /Applications/Buildlog.app
   ```

   This is needed once. Buildlog isn't signed with a paid Apple developer account, so without this step macOS says the app "is damaged" or "can't be opened". The line only removes the download flag from Buildlog. It changes nothing else.
5. Open Buildlog from Applications.

To update later, download the new version and replace the old app in Applications, then run the line from step 4 again. Your sessions are kept.

## Connect your AI agents

Buildlog finds your agents on its own. There is no plugin to install, and it never changes the agents' settings.

The first time it opens, it lists the providers it found: Claude Code, Antigravity and ChatGPT (Codex). Pick the ones you want to see. **Settings > Providers** adds or removes one later, checks its connection, and signs in to Antigravity or ChatGPT. Removing a provider hides its sessions, usage and limits. Nothing is deleted, and you stay signed in. Documentation, Ask and stories need Claude Code turned on.

### Claude Code

1. Install Claude Code and sign in, if you haven't already: [Claude Code setup](https://docs.anthropic.com/en/docs/claude-code/setup).
2. Use Claude Code as usual, in the terminal, in an editor or in the Claude app. Every session is saved on your computer in `~/.claude/projects`.
3. Open Buildlog. Your sessions show up within a few seconds, and new ones appear while you work.

If you keep Claude Code's data somewhere else (for example with `CLAUDE_CONFIG_DIR`), open **Settings** (⌘,), go to **Data folders** and press **Add folder**. Choose the folder that contains `projects`.

**Optional AI features.** Claude chat, documentation, Ask and project stories use the Claude Code installed on your computer and your own Claude plan. Buildlog checks for it in **Settings > Providers**. Timelines, search, usage and What's new work without it and use no tokens.

### Antigravity

Install Google's Antigravity and use it as usual. Buildlog reads its history from these folders, read-only:

| Antigravity | Folder |
| --- | --- |
| Desktop app | `~/.gemini/antigravity` |
| Terminal tool | `~/.gemini/antigravity-cli` |

Antigravity sessions are marked with its logo. The tabs at the top of the sidebar switch between all sessions and those of one provider.

### T3 Code

Buildlog reads the local T3 Code database at `~/.t3/userdata/statev2.sqlite` in read-only mode. Open **All sessions**, click **Sync now**, then choose **ChatGPT** for T3 Codex threads or **Antigravity** for Google’s agent. The filters also apply to the sidebar. Continue these conversations in T3 Code.

For Antigravity, Buildlog uses matching transcripts under `~/.t3/userdata/providers/antigravity` when available. Otherwise it reads T3 messages, as it does for Codex. Message imports include requests and replies. Codex token counts come from T3’s local usage records when available. Regular ChatGPT chats and standalone Codex history are outside this import. Threads already deleted in T3 are skipped. As with other sources, previously imported sessions remain archived if the source disappears.

### Check that everything is found

Open **Settings** (⌘,) and look at **Data folders**. Each folder shows a tick when it is found. If Buildlog says "Session data not found", press **Choose folder** and pick the folder where Claude Code keeps its data.

## Where your data is

| What | Where |
| --- | --- |
| Buildlog's own database | `~/Library/Application Support/Buildlog/buildlog.db` |
| Claude Code's sessions (only read) | `~/.claude/projects` |
| Antigravity's history (only read) | `~/.gemini/antigravity` and `~/.gemini/antigravity-cli` |
| T3 Code's threads and usage (only read) | `~/.t3/userdata` |

Buildlog never edits or deletes the agents' own files. **Settings** shows the database location, with a button to open it in Finder.

## Uninstall

1. Quit Buildlog and move it from Applications to the Trash.
2. To remove its data too, delete the folder `~/Library/Application Support/Buildlog`. Your Claude Code, Antigravity and T3 Code files are not affected.

## Build it yourself

You need a Mac with macOS 14 or newer, Apple's command line tools (`xcode-select --install`), [Node.js](https://nodejs.org) 24 or newer and Git.

```bash
git clone https://github.com/shivendragt-design/buildlog.git
cd buildlog
npm install
npm run dev       # opens Buildlog with live reload
npm test          # runs the tests
npm run test:native  # runs the same tests in the engine the app uses
npm run dist      # builds dist/native/Buildlog.app
npm run check     # opens that app on an empty database and closes it again
npm run release   # builds the .dmg and .zip downloads for Apple Silicon and Intel
```

Copy `Buildlog.app` from `dist/native` into Applications to use your own build. Buildlog is a Mac app. There are no Windows or Linux builds.

## How it works

- **Finding sessions.** Buildlog looks in `CLAUDE_CONFIG_DIR`, the folder Claude Code itself reports, `~/.claude`, and any folder you add in Settings. It needs no hooks and never touches Claude Code's settings.
- **Syncing.** It watches the transcript folder, looks again only at the project that changed, and reads only what was added since last time. A check every 10 seconds backs that up, or every 3 seconds where watching is not possible. Sync buttons do the same on demand. **Sync automatically** in Settings turns the watching off.
- **Keeping history.** If Claude Code deletes or shortens a transcript, the imported copy stays.

## Search and export

- **Search everything.** Press ⌘K. It looks through session names, your requests, replies, files and commands, and groups what it finds by session. Every word has to be there. A result opens the session at that request, with the words marked. With nothing typed it lists your recent sessions.
- **Find on the page.** Press ⌘F in a session, a project timeline or What's new.
- **Export.** The download button at the top of a session saves it as Markdown or JSON, or shows its original file. Stories can be copied, or saved as Markdown, with or without their sources, and as JSON.
- **Forks.** A session that was forked is marked, and **Forked** opens the one it came from.

## Chat

Prompt and build from inside Buildlog, with the timeline next to the chat. Click a request there to go to it, drag its edge to resize it, or hide it with the button at the top.

- **New session.** Press **New session** (⌘N), pick a folder, then choose Claude, Antigravity or ChatGPT and a model. Antigravity uses the local `agy` CLI (`agy login`). ChatGPT uses Codex CLI (`codex login` with ChatGPT). Both accept text prompts; images can only be sent to Claude. Codex shows its default until its local model list is available. Plan items that are still open are offered as starting points.
- **Continue a session.** The **Chat** tab is available for Claude Code, Antigravity CLI and Codex sessions started in Buildlog. Imported T3 and Antigravity desktop conversations remain read-only. Its earlier requests are shown as a chat, and your next message continues it.
- **While Claude works.** Replies, the files it changed (with their diffs) and the commands it ran appear as they happen. **Stop** ends the request. When Claude asks before a step, a question or a plan, the answer is given in the chat, and the session shows **Needs you** in the sidebar.
- **Unsent messages.** What you have typed or attached stays with its session, or with its folder for a new one, while you look at something else, until you close the window.
- **Modes.** Claude has Ask first, Accept edits, Plan and Auto. Antigravity has Sandbox, Accept edits, Plan and Auto. ChatGPT has Read-only and Workspace write.
- **Model and reasoning.** Pick any model the provider offers and, where the model has them, how much it should reason. The last choice is kept for next time.
- **Images.** Attach them with **+** or paste them, for Claude only.
- **Permissions.** "Allow for this session" lasts only for that session and is never written to your settings.
- **Open in another app.** If another app is working in a session, Buildlog asks you to wait until it is done there. If the other app is only open, you can choose to continue here.
- **What it runs.** Your own installed, signed-in Claude Code, with your own settings, tools, hooks and plan limits. Buildlog does not sign in for you or change Claude Code. Sessions are saved where Claude Code always saves them, so they also show up in its own apps, and they are added to the timeline like any other.
- **One connector for each agent.** They are `claude.ts`, `antigravity.ts` and `codex.ts` in `src/main/chat`. Every session records which agent made it.

## Tokens and limits

- **Context window.** The ring beside the message box shows how full Claude's context window is. Click it for what fills it and your plan limits. It turns orange when it is almost full. What fills it is only known once Claude has replied in a Buildlog chat. For other sessions the total comes from the transcript, so it is a close estimate.
- **Plan limits.** The rings above **New session** show how much of your Claude (orange), Antigravity (green) and ChatGPT (blue) plans is used. They appear once a provider has reported its limits. The outer ring and the number under it are the weekly limit. The inner ring and the number inside it are the 5-hour limit. Numbers from 80% are bold. Point at one for reset times, or click it to open Usage. If Antigravity has several groups of models, the fullest one is shown.
- **Menu bar.** The same rings are in the macOS menu bar, with the 5-hour number beside each. They stay there while the window is closed, because closing it does not quit Buildlog. Click them for both limits and when they reset, **Refresh Now**, or to open or quit Buildlog.
- **Each request.** The timeline shows the tokens every request used, subagents included.
- **Usage → T3 Code.** When a compatible local daily summary is available, Buildlog shows its reporting period, snapshot time, daily totals, model breakdown, estimated costs and cache savings. That summary can cover as little as one day, so earlier days, up to 90, are added up from T3 Code's own usage records at Buildlog's prices. Open Usage in T3 Code to refresh its saved data. Buildlog checks for updates every 15 seconds while Usage is open. Estimates can differ from your bill.
- **Periods.** Both views show the last day by the hour, or 7, 30 or 90 days by the day, and can show one provider at a time.
- **Usage → Sessions.** Filter imported requests by project, provider or date. Each session shows the model that did most of the work. These totals can differ from T3’s overview because that includes usage outside the imported threads. Codex samples are matched by native thread ID and attributed to the preceding request by timestamp. Native helpers without their own imported thread count toward the parent. Each day has separate bars for Claude, Antigravity and ChatGPT. Sessions appear in order of last activity. Choose **Highest cost** to sort by estimated price.
- **Session costs.** The **Est. cost** column and filtered total use standard USD rates per model from a bundled December 2026 snapshot of T3’s LiteLLM rate data. Each response is priced separately, including cache reads and writes. Claude writes default to the five-minute rate when the duration is missing. An asterisk marks a subtotal for known rates, and a dash means no price is available. These estimates exclude subscription fees, provider discounts and custom pricing. They work offline without T3.
- **Token calculation.** Total tokens include uncached input, cache reads, cache writes and output. Thinking is part of output. Cache hit rate is the share of input tokens served from cache. The two views are independent and never added together.
- **Where the numbers come from.** Token counts come from the transcripts on your computer and what Claude Code says while it replies in a Buildlog chat. For limits, Buildlog asks the installed `claude`, `codex` and `agy` tools of the providers you turned on, when it opens and every 5 minutes while it runs. They look the limits up with your own sign-in. No message is sent to a model, so this uses no tokens.

## Antigravity

Buildlog also shows conversations from Antigravity, Google's coding agent, next to your Claude Code sessions. It reads the desktop app's history in `~/.gemini/antigravity` and the terminal tool's in `~/.gemini/antigravity-cli`, both read-only, and uses no tokens to do it.

- Each message you sent becomes a request, with the files Antigravity wrote, the commands it ran and the tokens it used.
- Work done by helpers Antigravity started counts toward the request that started them.
- Titles and project folders come from Antigravity's own list when it has them. Conversations without a folder are under "No project folder".
- Antigravity sessions are marked with its logo. The Chat tab can continue Antigravity CLI sessions in their project folder.
- Tabs at the top of the sidebar show all sessions, or only those of Claude Code, Antigravity or ChatGPT. The choice is remembered. Moving sessions while one app is shown leaves the hidden ones where they were.
- Under **Usage → Sessions**, "All apps" and a button for each provider split the totals. Antigravity's plan limits are in the rings at the top of the sidebar.

## Order and deleting

- **Order.** Projects and sessions start with the latest first. Drag a row in the sidebar to move it, or use the menu on the row, which also renames it. New ones appear above what you arranged. **Sort by latest** goes back to the order by date.
- **Deleting.** The menu on a row, or a right-click, deletes a session or a project after asking. A session goes with its documentation and answers, a project also with its plan and stories. Stories that already quote a deleted session keep those quotes, and notes Claude made while reading for a story stay in the database for up to 180 days.
- **What stays.** Claude Code's own files are never touched. Buildlog remembers what you deleted, so it does not sync back in. **Settings > Deleted sessions** reads all of it again, if Claude Code still has it. A new session in a deleted project's folder brings the project back with only that session.

## Themes

Pick one in Settings, under Appearance: System, Light, Dark, Extra dark, Matcha or Tiles.

Extra dark is true black. Matcha is a white page on soft green. Tiles is bright blocks on black. Both show the session's numbers above its timeline: requests, lines written, files, the time Claude spent, and errors that were never resolved. Press the errors to open the request they came from, and again for the next one. Lines and errors of requests you rewound are left out. "Session summary" in Settings turns the numbers off, and windows too short for them leave them out.

The colours are in `src/renderer/src/themes.css`.

## Timelines

A session's **Timeline** lists its requests, latest first. Click one, or press Enter, to see your full request, what happened, the files with their diffs, the commands with their results, and the tokens it used. Narrow the list by label, find words with ⌘F, or jump to a date. It updates while an agent works, and the session is marked **Live**.

### Project timeline

Click a project name in the sidebar and choose **Timeline**. Requests from all its threads appear together by day, newest first, even when the sidebar shows a single provider. The number beside the time is the project sequence. The provider and thread link above each request opens the original thread at its own request number. Click the request itself to expand details in place.

Use **⌘F** to search within the project, the calendar to jump to a day, or the change labels to narrow the list. Copied history in a fork appears once. The **Sessions** tab keeps the original thread list.

### The strip above the timeline

One bar per request, as tall as the work it caused, in the colour of the change. The frame shows what is on screen.

- **Point** at a bar to see what you asked, what Claude did, the files and the time it took.
- **Press** a bar to go there, or **drag** along the strip to move through the session. Press a date to go to that day.
- **Marks** under a bar: a red dot for an unsolved error, a dash for a request that was stopped early, a green diamond for a release. A hollow bar was rewound later. A pulsing bar is being worked on now.

### What the timeline claims, and why

| Label | Meaning |
| --- | --- |
| Verified | A recorded tool result shows the exact change, or Claude Code's file backups differ before and after the request. |
| Inferred | Worked out from the text of a shell command. The transcript does not prove the result. |

Summaries are quoted or shortened from Claude's own messages, never written by Buildlog. Labels and "resolved" errors are inferred.

### Labels

Every request has one label, worked out on this computer without AI. The filters, the activity strip, the summary and What's new all use the same ones.

| Label | What it is for |
| --- | --- |
| New | Things the app can do now |
| Design | How it looks and moves |
| Fixed | Things that were broken |
| Discussion | Questions, plans and previews, where nothing changed |
| Other | Publishing, installing, setup, notes, tests and tidying code |

A change to the app counts for more than the work around it, so "add a cart and deploy it" is New. A request is only more than Discussion if something outside a temporary folder was saved, installed, committed or deployed.

## Documentation and Ask

Both are tabs of a session. They use your own Claude plan, and Claude gets no tools.

- **Documentation.** Claude writes the session up: the requests in order, the decisions, bugs and fixes, and the files that changed. Buildlog first says how many tokens go to Claude and how many secrets were removed. When the session has grown since, it says how many entries are missing, and **Update** writes it again.
- **Ask.** Ask what changed, when or why. Claude answers only from the recorded history and links to the requests it used. The answers are kept with the session.

## Project stories

Open a project and choose **Generate project story**. You pick the sessions, and Claude writes a development journey, a case study and, if you want them, interview notes.

1. **Collect.** Every request from the picked sessions is put in order and numbered. Requests that appear twice because a session was forked are counted once. Sessions from other folders that touched the project are offered but never picked for you. Missing history is listed, not glossed over.
2. **Read.** Claude reads the full history in parts of about 115,000 characters and notes what happened, who it came from and how that is known. Every request has to be accounted for. Skipped ones are asked about again, and reported if that fails.
3. **Connect.** The notes become milestones, decisions, rejected suggestions and features followed across sessions.
4. **Write and check.** Each section is compared with the requests it cites. Clear mistakes are corrected, doubtful statements are flagged. Quotes must match your words exactly.

Every claim in the notes is marked as said by you, shown in the sessions, or Claude's interpretation. A number such as `#12` opens the original request with its files and results.

Documents can be edited, and single sections rewritten. Nothing is regenerated on its own: new sessions only show a notice, and a new version never replaces an old one or your edits. Notes on parts that have not changed are reused, so a later version is quicker.

Claude does not see images you attached, only that there was one. The check is also done by Claude, so read a story before you share it.

## Plans

**Plans** (⌘L) in the sidebar shows the open items of every project in one place. It is also the page Buildlog opens on, unless you choose **All sessions** under **Settings > Start page**.

- **Find.** Show the projects that are **Ready to work**, **All plans** or the **Unmapped** drafts, and search their names, tasks and details.
- **Before there is a folder.** **New project plan** starts a draft with only a name. **Map to folder** ties it to a project later. Click a draft's name to rename it.
- **Projects you already have.** **Add existing project** starts a plan for one.
- **From plan to work.** **Start session** opens a new session with the open items already typed in, ready to send, and **Work on this** does it for one item. **Copy** puts them on the clipboard instead.
- **Tick, edit and add** items right there, with **Undo** if you slip. The project's own page changes with them.

Every project also has a **Plan** tab: one page for what you want to change or add, with checkboxes, bullets, headings and plain writing. Type `[]` for a checkbox, `-` for a bullet or `#` for a heading, or use the buttons. It saves as you type.

- **Details.** Shift and Enter starts a line of details under an item. Enter on an empty line goes on to the next item.
- **Done.** A ticked item moves to the Done list at the bottom with the date. Untick it there to put it back under its heading. Ticked items inside another item stay where they are.
- **Copy for Claude.** Highlight lines on the page and copy them at once, or pick items in the window, at any depth. They are copied with their details as a request to paste into Claude Code. An item picked without the one it sits in keeps that one's title as a heading. Finished parts are left out. Recognisable keys and passwords are left out of the copy.

## What's new

Every project has a **What's new** tab. For git repositories, Buildlog reads your local commit history (`git log`) directly — trusting your commit subjects and bodies without rewriting them — and lets you press **Sync PRs** to fetch GitHub pull requests via the installed `gh` CLI and group commits underneath each PR. Search the list, show only PRs or commits, or narrow it by kind of change. When a commit or PR matches a Buildlog session or request, you can jump straight to it. Folders that are not git repositories fall back to local session change summaries (`src/main/whats-new.ts`).

It runs on this computer without AI, so it uses no tokens.

## Privacy

- Everything is stored in one SQLite file. Settings shows where it is.
- Buildlog uploads nothing itself, and the window's security policy blocks all network access. To show your plan limits, it runs your signed-in `claude`, `codex` and `agy` tools, which contact their own services. Nothing from your sessions is part of that.
- Pressing **Sync PRs** on a project's **What's new** tab runs your local `gh pr list` command for that repository and caches the PR metadata in SQLite. Pressing **Sign in** runs your local `codex login` or `agy login` tool.
- Plans stay in that file too. They are never sent to Claude, only copied when you choose to.
- Session history goes to Claude only when you generate documentation or a story, rewrite a section, or ask a question. Buildlog says what is sent before it starts. It runs `claude -p` through your own account with every tool turned off, outside your project, without saving or resuming a session.
- The provider you select in chat can read and change files in your project. It starts only when you send a message, only in the folder you picked or the session's own folder, and only that session's history is used. Claude can change files there, as in Claude Code itself. Keys Buildlog recognises are hidden in what the chat shows, but Claude itself still sees your files.
- Recognisable keys, tokens and passwords are removed on import, so they do not reach the database, exports or Claude. Detection works on known patterns and cannot catch everything, so check an export before sharing it.

## Keyboard

| Keys | Action |
| --- | --- |
| ⌘N | New session |
| ⌘L | Plans |
| ⌘K | Search everything, grouped by session |
| ⌘F | Find words in this session (Return next, Shift+Return previous) |
| J, K | Next and previous request |
| Enter | Open or close a request |
| Home, End | First and latest request |
| ←, → | Previous and next request, when the strip is selected |
| ⌘B | Show or hide the sidebar, or bold while writing a plan |
| ⌘, | Settings |
| Shift Enter | Plan: add details to an item |
| Tab, Shift Tab | Plan: indent, or move back out |
| ⌘Enter | Plan: tick an item |
| ⌥↑, ⌥↓ | Plan: move an item |

## Code

See the [developer guide](docs/architecture.md) for the data flow, feature map and how to run with a separate database.

```
src/main/transcript   transcript records -> requests, files, commands
src/main/sync         finding transcripts, watching, incremental import (engine of its own)
src/main/ai           claude -p, prompts, session digests
src/main/story        project stories: collecting, reading, writing, checking, export
src/main/db.ts        SQLite storage and full-text search
src/shared            types, plans, removing keys and passwords
src/renderer          React, Tailwind and shadcn/ui interface
src/runtime           the parts of Node the code above uses, for JavaScriptCore
native                the Mac app around it: window, menus, SQLite, processes, file watching
scripts               building, checking and releasing
tests                 npm test
```

`npm run dev:dial` opens [DialKit](https://github.com/joshpuckett/dialkit) for tuning radius, accent and spacing. It is for development only and is left out of every build.

If a new Claude Code version changes its transcript format, start in `src/main/transcript/parser.ts`. Raise `PARSER_VERSION` after a fix and stored sessions are read again.

## License

[MIT](LICENSE). The Allo typeface in `src/renderer/src/assets/allo` and the Commit Mono font are under the SIL Open Font License.
