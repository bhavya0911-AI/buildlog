# Working on Buildlog

Rules for every agent that changes, reviews or tests this app. Start with `README.md` and `docs/architecture.md`.

## 1. Reinstall the app after every change

When the app's code changes, rebuild and reinstall it as part of the same task, without being asked.

1. Run `npm run typecheck`, `npm test`, `npm run test:native`, `npm run build` and `npm run check`.
2. If Buildlog is running, make sure no chat in it is still working, because quitting ends that work. Then quit it normally.
3. Replace the installed copy:

   ```sh
   old=$(mktemp -d)
   ditto dist/native/Buildlog.app /Applications/Buildlog.app.new
   [ ! -e /Applications/Buildlog.app ] || mv /Applications/Buildlog.app "$old/"
   mv /Applications/Buildlog.app.new /Applications/Buildlog.app
   diff -r dist/native/Buildlog.app /Applications/Buildlog.app
   ```

4. Reopen it if it was running, and say in the final message that it was reinstalled.

Changes to documents or tests alone do not need this.

## 2. Show a before and after

Show the user a before and after of every change in the final message.

- Capture the "before" prior to editing, and the "after" from the new build: same screen, theme, window size and data.
- For a change that cannot be seen, put the old and new behaviour or measurements side by side. Take measurements under the same conditions.

## 3. Reviewers use the app themselves

Agents asked to review or test Buildlog run it and try real tasks in it. They are not given screenshots to judge.

- Each agent gets its own copy of the built app, its own throwaway `HOME` (also set as `CFFIXED_USER_HOME`) and its own `BUILDLOG_DATA_DIR`, filled with made-up sessions.
- The app can be driven with a script: set `BUILDLOG_CHECK` to the path of a JavaScript file, which runs in the window. `scripts/check-app.mjs` shows how.
- Never open the user's real data: `~/Library/Application Support/Buildlog`, `~/.claude` or `~/.t3`.
- For each finding, say what was done in the app to see it.
