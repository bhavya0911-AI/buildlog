# Buildlog developer guide

Buildlog is a desktop journal for the Mac. It reads local Claude Code, Antigravity and T3 Code history, groups sessions by working folder, and presents each request alongside evidence of what happened. You can browse, search, export and review usage without running an AI job. Claude Code also powers optional writing features. Interactive chat runs Claude Code, Antigravity or Codex.

## The parts

Buildlog ships no browser and no Node. `native/` is a small Swift app that uses what macOS has: WKWebView draws the page, JavaScriptCore runs the TypeScript in `src/main`, and the system SQLite holds the database.

- `native/App.swift` owns the window, menus, dialogs, the page and its messages. `native/Engine.swift` is one JavaScriptCore engine with a thread and an event loop. There are two: one behind the window and one for sync. `Database.swift`, `Child.swift` and `Watcher.swift` do SQLite, child processes and FSEvents. `StatusBar.swift` draws the plan limits in the menu bar.
- `src/runtime/` implements the parts of `node:fs`, `node:sqlite`, `node:child_process` and so on that Buildlog uses, on top of the `__host` functions in `Engine.swift`. Using something new from Node means adding it there first. `npm run test:native` runs the tests against these, and `npm test` runs them in Node.
- `src/main/shell.ts` is what the rest of `src/main` uses to reach the app. `src/preload/bridge.ts` puts `window.buildlog` on the page.
- `scripts/build.mjs` builds all of it. `native/Buildlog.entitlements` lets JavaScriptCore compile what it runs. Without it everything still works, but many times slower.

Closing the window frees the page. Keep long lists on `hooks/use-rows.ts`, which draws only the rows near the view, and large views behind `lazy()`, so memory does not grow with the history. The timeline keeps where you were in a `Place` (`hooks/use-place.ts`) while another tab is showing.

## Follow one request from disk to screen

1. **Startup.** `src/main/index.ts` opens the SQLite store, initializes AI jobs, stories and chat, registers the page's handlers, starts the sync engine and opens the window. `scripts/build.mjs` builds the sync engine's script as a separate entry point.
2. **Discovery.** `src/main/sync/worker.ts` opens its own connection to the same database. `engine.ts` coordinates scans, file watchers and periodic polling. `discover.ts` finds Claude roots and session files. A watcher names the folder that changed, so only that one is listed again; the periodic check lists them all. `antigravity.ts` reads the desktop and CLI histories separately.
3. **Interpretation.** For Claude, `src/main/transcript/reader.ts` reads records and `parser.ts` groups them into requests. `finalize.ts` produces the summary, change labels, file evidence, activities and token counts. The engine associates helper work with its parent request. Antigravity has its own reader and feeds the common storage model. The T3 adapter in `src/main/sync/t3.ts` joins thread, run and message projections by provider, uses native Antigravity logs where available and maps Codex runs to ChatGPT. T3 is polled during sync. The database schema is internal to T3, so check `tests/t3.test.ts` when it changes.
4. **Storage.** `src/main/db.ts` owns SQL, transactions, schema upgrades and the FTS5 search index. One session has ordered entries with related files, activities and token records. `Store.projects()` groups sessions by folder, skips empty sessions unless sync failed, and applies custom names and ordering.
5. **Refresh.** The worker reports changed session IDs to main. Main forwards a `changed` event. React hooks in `src/renderer/src/hooks/use-data.ts`, built on `use-live.ts`, refresh project and entry lists. The timeline can fetch a single entry's details separately.
6. **Display.** `src/renderer/src/App.tsx` holds navigation state. An ordinary Claude session opens in chat by default. A search result with an entry ID opens the timeline at that request. `components/session/session-view.tsx` decides which sessions can be continued: Claude Code, Antigravity CLI and Codex ones started in Buildlog.

For a missing request, check discovery and sync errors first, then parser output, stored entries and finally the renderer's selection and filters. A session can exist in SQLite while its counted prompt total is zero.

## Where to make a change

Paths in the UI column are relative to `src/renderer/src/`. Backend paths are relative to `src/`.

| Goal | UI | Backend or shared logic | Start testing with |
| --- | --- | --- | --- |
| Change layout, navigation or themes | `App.tsx`, `components/app-sidebar.tsx`, `index.css`, `themes.css` | `shared/types.ts` and `main/index.ts` for new theme names and native window colors | Inspect home, project, session and usage views |
| Merge project threads by time | `components/project/project-timeline.tsx`, `components/session/timeline.tsx` | `main/project-timeline.ts`, `Store.searchProject()` | project-timeline |
| Change timeline evidence or labels | `components/session/`, `lib/session-facts.ts` | `main/transcript/`, `main/sync/engine.ts` | sync, labels, session-facts |
| Change search or exports | `components/search-palette.tsx` | `shared/search.ts`, `main/db.ts`, `main/export.ts` | search-export |
| Change plan limits | `components/usage/limit-rings.tsx`, `components/usage/meter.tsx` | `main/limits.ts`, `native/StatusBar.swift`, `shared/usage.ts`, `Store.providerLimits()`, `main/index.ts` | limits, usage |
| Change usage totals | `components/usage/`, `lib/usage.ts` | `shared/usage.ts`, `main/t3-usage.ts`, `Store.usage()` | usage, antigravity, t3 |
| Change project plans or recent activity | `components/project/`, `lib/plan-editor.ts` | `shared/plan.ts`, `main/whats-new.ts` | plan, whats-new |
| Change docs, Q&A or stories | `components/session/`, `components/project/`, `hooks/use-ai-job.ts` | `main/ai/`, `main/story/` | story, search-export |
| Change live chat | `components/chat/`, `hooks/use-chat.ts` | `shared/chat.ts`, `main/chat/` | chat with the fake Claude fixture |

### Adding a field or action

For a field already returned by the API, start in the component. For new data, trace the existing `listEntries` call as a model. The renderer calls `window.buildlog.listEntries`, typed by `BuildlogApi` in `src/shared/types.ts`. The bridge in `src/preload/bridge.ts` passes every method on by its name. The handler of the same name in `src/main/index.ts` checks the request and calls `Store.entries()`. Keep filesystem and database access in main or the worker. For writes, check how other open views learn about the change.

### Adding another session source

Start with a small anonymized fixture and test import, repeat scans and updates. Follow the Antigravity integration through discovery, stable session IDs, folder attribution, entry conversion and usage. Extend `SessionApp` and `APP_NAMES`, then check database mapping, source filters, icons and usage breakdowns. Treat live chat as a separate capability. Each agent that can chat implements `Agent` from `src/main/chat/agent.ts` and is registered with the chat manager in `src/main/index.ts`.

## Data boundaries that affect changes

- **Incremental import.** Claude scans reuse a saved offset and parser state when the file prefix and parser version allow it. Test both a fresh import and an append. If parsing changes the meaning of stored entries, bump `PARSER_VERSION` in `src/main/transcript/parser.ts`. The engine checks this version for every source. A version bump cannot recover missing source files.
- **Persistent user work.** The database also holds plans, story drafts and revisions, generated docs, questions, names, ordering and settings. Preserve these during migrations. Check both an empty database and an existing one. Changing a table definition alone does not upgrade an existing table.
- **Deletion and restore.** Deleting a session removes its local rows and records an exclusion so sync skips it. Deleting a project also removes its plans and stories. Restore clears exclusions so available history can be imported again. It cannot recreate deleted user edits.
- **AI and privacy.** Documentation, questions and stories send selected material through the user's Claude CLI with tools disabled in a separate working directory. Interactive chat runs in a project folder and can change files. Keep these execution paths separate. Review `src/shared/redact.ts` when adding imported text or export fields. Pattern matching can miss sensitive content.

## Development and verification

Use `npm ci` for a fresh checkout with the lockfile. Node 24.11.1 worked for the tests and type checks on this checkout.

```sh
npm test
npm run test:native
npm run typecheck
npm run build
npm run check
```

For a development window with a disposable Buildlog database on macOS, run the following in the repository root.

```sh
BUILDLOG_DATA_DIR="$(mktemp -d)" npm run dev
```

This changes where Buildlog keeps its own data. It still discovers real agent histories and can run Claude in real projects. Use synthetic fixtures in `tests/` for isolated import experiments: `tests/home.ts` gives each test its own home folder, database and sync. The normal macOS database is at `~/Library/Application Support/Buildlog/buildlog.db`.

For a focused check, run `npm test -- tests/sync.test.ts tests/labels.test.ts` or substitute the relevant test files. Verify visual changes in the app as well, because its WebKit can differ from your browser. Build output goes to `out/`. `npm run dist` writes `dist/native/Buildlog.app`, and `npm run release` writes the downloads to `dist/`.
