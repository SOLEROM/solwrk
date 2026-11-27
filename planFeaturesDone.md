# solWrk — planFeaturesDone: what was built from planFeatures

**Status:** record, moved out of `planFeatures.md` on 2026-11-27 when that list was
cleaned. It names each feature built from the list and the small choices made on the
way, each of which can still be reversed.

# Already built

Taken out of the list in `planFeatures.md`. The help pages under `help/` describe each one.

Built 2026-11-26, with the checks they needed:

- Checks with real Claude sessions (results in `README.md`), and the refusal of a second
  agent with the same name.
- Hook-based activity collector (`activity_hooks: true`) and the `working` / `idle` /
  `needs you` badges.
- Findings extras: unfiled count, "written by", state folders as tabs.

Built 2026-11-26 in one quick pass:

- No-host-paths test.
- `stopped` badge on a workload.
- "Copy attach command" in the role menu.
- Status bar hints (layout save state, "input → focused panel only").
- Top bar: breadcrumb, counts for the selected workload, address chip.
- Board footer: row total, line numbers of malformed rows, time of the last change.
- Exited-role strip with a "Restart role…" button.
- Clickable URLs, copy on Shift-select, "Copy screen".
- Find in a terminal's history (done by tmux, not by the xterm.js addon).
- Uptime per role (in the code and the tests; the help pages do not mention it yet).

Built 2026-11-26, the full form:

- "Hide panel" as its own action (was section 2): in the role menu and on the "not running"
  placeholder; the role is marked `hidden` in the tree and its panel comes back in the
  place it had. The place logic is `shared/src/hidepanel.ts`.
- Named user layouts (was section 3): up to 30 per workload under names of your own, as
  buttons on the bottom bar beside the built-in ones; "Save layout…" opens the list that
  saves, applies, replaces, renames and deletes them. Stored by the backend in
  `named.<workload>.json`; the one layout of the old "Save layout" is taken over as
  `Saved layout`. The logic is `shared/src/namedlayouts.ts`.

- Notifications (was section 6): a switch in the top bar, off until turned on and
  remembered per browser. While the cockpit tab is in the background, a role that starts
  to need you or exits is told by a browser notification and counted in the tab title
  (`(2) solWrk cockpit`); a click on the notification opens the role's panel. No sound.
  On a `--public` plain-HTTP address only the tab title is marked, and the switch says
  why. The logic is `shared/src/notify.ts`.

- Board filter, sort and search (was section 11): a click on a column head sorts (up, down,
  back to the board's own order); the status counts in the head are filter buttons, the
  front and the owner are drop-down lists of the values on the board; one search box over
  id, title and objective. `12 of 40 tasks` and **Clear** appear while something is in
  force. The view outlives live updates and is remembered per workload in the browser.
  The logic is `shared/src/boardview.ts`.

- Search across the state folders (was section 13): a box at the top of every files panel
  finds a word or a phrase, case ignored and taken as plain text, in every state folder of
  the workload. The results replace the file list: a count, then folder, file, line number
  and the line with the hit marked; a click opens the file at that line, as source. The
  backend searches (`GET /api/workloads/:id/search`), through the checks of the file views
  and inside fixed limits, and says which limit cut a result short. The logic is
  `shared/src/statesearch.ts`.

- Per-role output log (was section 14), built 2026-11-26: `output_log: true` in a workload
  file, off by default, makes tmux copy what each role prints (`pipe-pane`) to
  `<state folder>/logs/<workload>/<role>.log`, owner-only, capped per role by
  `output_log_max_kb` (default 4096) with the newest output kept. The log outlives
  `wrk down`; **Open output log** in the role menu, on the "not running" placeholder and on
  the exited strip replays it in a read-only terminal panel, and **Delete output log…** or
  `wrk logs --delete` removes it. A logged role is marked `log` in the tree. This relaxes
  `plan0.md` §6 for workloads that turn it on; the README and the Security page say so.
  The logic is `shared/src/outputlog.ts`, the writer `runner/output-log.sh`.

- Workload-level actions in the UI (was section 15), built 2026-11-26: **Add a front to …**
  in the menu of a worker role's front asks for a name, writes it to `fronts` in the
  workload file through the Config view's save path, starts the new role and opens its
  panel; **Remove front …** stops a front's role and takes it out of the file. **Start
  all…**, **Restart all…** and **Stop all…** in a workload's `⋯` menu act on the whole team
  behind one question that names the workload and the roles; the tree shows the progress
  (`restarting 2/5`) and a dialog lists the roles when one failed. One such action per
  workload at a time. The runner got `--all` and `--json` for `up`, `restart` and `down`.
  The logic is `shared/src/fronts.ts` and `shared/src/team.ts`, the backend
  `backend/src/team.ts`.

- Keyboard shortcuts and command palette (was section 17), built 2026-11-26:
  **Ctrl+Shift+K** opens a palette over every command, role, terminal, workload, layout,
  state folder and hidden panel: type to filter (parts of words, any order, then letters in
  order), arrows and Enter, Esc closes, and the focus goes back where it was. Each row shows
  its shortcut. Seven more defaults, all Ctrl+Shift so that a terminal loses nothing: **O**
  go to role, **→** / **←** next and previous panel, **M** maximize, **H** hide, **F** find
  in the terminal (as before), **G** the board. One capture-phase key listener takes a
  shortcut before xterm.js sees it and lets every other key through. Every command's
  shortcut can be changed, removed or added on **Config › Keyboard shortcuts**: record by
  pressing, clear, reset one, reset all, conflicts and refusals at the moment of recording,
  a mark on what differs from the default. Stored on the host in
  `~/.config/solwrk/shortcuts.yaml` through the Config view's save path, checked by the
  backend, in force without a reload; a broken file falls back to the defaults. The manual
  page `help/guide/shortcuts.md` draws the defaults on a keyboard (a `keyboard` block that
  the Help view draws as SVG; a test pins it to the defaults), lists every command and
  gives the reason for each key. The logic is `shared/src/keycombo.ts`,
  `shared/src/shortcuts.ts`, `shared/src/palette.ts` and `shared/src/keyboard.ts`.

- End-to-end browser tests (was section 9), built 2026-11-26: `npm run test:e2e` builds and
  runs 13 spec files, 64 tests, in headless Chromium with Playwright (`tests/e2e/`). Every
  spec file starts a cockpit of its own on a free port, with its own state and config
  folders, tmux socket, scratch workload and the fake `claude`, and removes all of it; the
  user's cockpit, config and tmux sessions are not touched. Covered: sign-in, a terminal,
  the built-in and the named layouts, start / stop / restart and the exited strip, the find
  bar, links and copy, hide panel, notifications, the board view, the state search, the
  output log, team actions and fronts, the shortcuts and the palette. `npm test` is as
  before and needs no browser. The suite found and fixed: an exited role without its exit
  code and time (tmux with libutempter loses the end of a pane's process; `listPanes` now
  makes tmux collect it), which was also the test that failed now and then in `npm test`;
  an output log replayed with a restart drawn over the screen before it, and with its
  newest lines lost when the panel got lower (`?1049l` in the start line and after the
  replay, now `?1047l`); `1024.0 kB` for a size just under a megabyte. `README.md`, "Tests",
  says how to run it and what it needs.

## Small choices from the quick pass, open to reversal

Each is a one- or two-line change.

- **`stopped` badge:** a workload with nothing up but an exited role still shows `0/N up`.
- **Breadcrumb:** "project" is the name of the workload's root folder, since a workload
  file has no project field (the demo reads `demo / demo`).
- **Board:** the ledger path and the malformed-rows warning moved from the header to the
  footer, where a long board can scroll them out of view.
- **Exited strip:** shows the exit status when tmux reports one; "Exited" is yellow, not
  the mockup's red; other terminals get the strip without the button.
- **Links:** a plain click opens a URL, with no modifier key.
- **Copy on select:** every Shift selection shows a toast.
- **Find:** uses tmux copy mode, so anyone attached to the same role sees the scrolled view.
- **Host-path tests:** `tests/spec.test.ts` has an older, narrower check that overlaps the
  new `tests/no-host-paths.test.ts`.
- **Hide panel, what is cleared:** a preset layout clears the list of hidden panels;
  a named layout stores it and applying one brings it back.
- **Hide panel, where:** only role panels can be hidden, not the board, flow and files
  panels or the other terminals. There is no hide button on the tab (section 1 was skipped).
- **Hide panel, menu wording:** "Hide panel (keeps its place)" sits beside the old
  "Close panel (detach only)"; a hidden role's first entry reads "Show panel (where it was)".
- **Hide panel, its own cell:** a panel that was alone in its cell comes back by building
  the arrangement again, so an open board or files panel is drawn anew (a files panel goes
  back to its first file). A panel that was a tab comes back without that.
- **"Not running" placeholder:** "Start role…" is now the blue button, as in the mockup,
  to tell it from "Hide panel" beside it.
- **Named layouts, where:** kept by the backend, one file per workload, like the old
  slot; so they are shared by every browser of this cockpit, not per browser.
- **Named layouts, the old slot:** taken over once as `Saved layout`; `user.<name>.json`
  stays on disk, unused. "Load saved" is gone.
- **Named layouts, names:** 1 to 40 characters, case ignored when comparing, and not the
  name of a built-in layout on the bar; at most 30 per workload.
- **Named layouts, overwrite:** never by saving alone. "Replace" on the row asks once
  more; typing an existing name turns the save button into "Replace …", which leads to
  the same question. Delete asks in the row too, not in a separate dialog.
- **Named layouts, the bar:** at most four buttons, fewer when the bar is crowded; the
  rest behind "+N more…" and "Manage (N)…", which open the same dialog as "Save layout…".
  The order is the order of creation; it cannot be changed.
- **Named layouts, apply:** a layout that cannot be restored leaves the panels as they
  were. Applying does not ask first, like the built-in layouts.
- **Named layouts, not in the workload menu:** the `⋯` menu of a workload in the tree
  still lists only the built-in layouts.
- **Save hint:** names the layout after a named save; nothing on the bar marks which
  layout is "the current one", since any change of the arrangement would make it untrue.
- **Notifications, one switch:** it turns the browser notification and the tab-title
  count on and off together; there is no way to have the count alone where notifications
  work.
- **Notifications, where the switch is:** a small button in the top bar
  (`notify: off / on / title only`), not a setting in the Config view; the choice is kept
  in the browser's storage, so per browser and per address.
- **Notifications, refused permission:** the switch stays on as `notify: title only`
  (yellow) with the reason in its tooltip and in a red note, since the count still works.
  To be asked again, turn it off and on.
- **Notifications, "background":** another tab is shown, or the browser window does not
  have the keyboard. A cockpit that is visible beside the window you type in counts as
  background.
- **Notifications, "needs you":** the same sign as the red row, so it also fires for a
  question read from the screen in a workload without `activity_hooks`.
- **Notifications, "exited":** only `up` to `exited`. A stop from the cockpit or `wrk down`
  ends the session (`not running`) and a restart keeps the role up, so neither is told; a
  role that vanishes because its tmux session was killed from outside is not told either.
  An exit with status 0 is told like any other.
- **Notifications, what is not told:** skill sessions and other terminals; a role first
  seen in a state (page load, a workload just added). Changes that happened while the
  backend was unreachable are told at the reconnect, if the tab is still in the background.
- **Notifications, the count:** events since you last looked at the tab, not roles; it
  goes back to zero, and shown notifications are closed, when you return. A second
  notification for the same role takes the place of the first.
- **Board view, where it is kept:** in the browser's storage, one entry per workload
  (`solwrk.board.<workload>`), so per browser and per address, not shared like the named
  layouts. Sort, filters and the search text are all remembered, the search too.
- **Board view, "the board's own order":** the order the backend sends, which is by
  priority, then status by name, as in `wrk status`; not the order of the ids in the file.
- **Board view, the count:** reads `12 of 40 tasks`, not "rows", since the footer uses
  "rows" for the lines of the file. The footer and the status counts stay whole-board.
- **Board view, status filter:** the status counts in the head are the buttons, and several
  can be on; front and owner are drop-down lists with one value each.
- **Board view, a value that left the board:** the filter is kept and shown with a count of
  0, not dropped, so the view does not widen by itself; the empty state names it.
- **Board view, search:** every word must be found, in any order, somewhere in id, title or
  `objective`; no other field is searched, and a match in `objective` is seen only after a
  click on the row when that field is not a column.
- **Board view, sort:** a task without a value is last in both directions; equal tasks keep
  the board's order in both directions; a sort by a column that was taken out of `columns`
  is ignored. `status` follows `status_enum`.
- **Board view, the API:** `GET …/board` now also sends `statusEnum` and `frontField`.
- **Board view, the front list:** left out when `front_field` is `owner` or `status`, and
  either list when no task has the field.
- **State search, when it runs:** after a pause of 0.3 s in typing, and at once on Enter;
  it runs again by itself when a state folder changes.
- **State search, what a match is:** a line that holds the text, case ignored. Several
  words are one phrase, not "every word somewhere" as in the board search. No regular
  expressions, no whole-word switch.
- **State search, the least text:** 2 characters; one character would match nearly every line.
- **State search, the limits:** 200 lines in all, 20 of one file, 1000 files and 16 MB read,
  no file over 512 kB, 240 characters of a long line. All in `STATE_SEARCH`.
- **State search, the count:** matching lines, not single hits; `200+` when lines were left out.
- **State search, where the box is:** in the files panels only, and it always searches every
  state folder, not only the one the panel shows. Nothing in the tree or the top bar.
- **State search, one per workload:** the text and the results are shared by the files
  panels of a workload, and are not remembered over a reload.
- **State search, the opened file:** shown as source with line numbers, also Markdown,
  since a line of the source has no sure place in the rendered page.
- **State search, file names:** only the text of files is searched, not their names; the
  board is not searched (it has its own search).
- **Output log, the keys:** two flat keys at the top of the workload file, `output_log` and
  `output_log_max_kb`, like `activity_hooks`; not a mapping. The limit is checked also
  while the log is off.
- **Output log, no setting per role:** every role of the workload is logged, shells too.
  Skill sessions and other terminals never are.
- **Output log, the limit:** 4096 kB per role by default, 64 kB to 1 GB. Two files, each at
  most half the limit less 512 bytes: the current one and one predecessor (`.log.1`). So
  between half the limit and the whole of it is kept, never one exact amount.
- **Output log, the writer:** a shell script that copies with `dd`, so nothing waits in a
  buffer; one small `dd` process per role, started again every `limit / 8 kB` reads.
- **Output log, restart:** the same file goes on, below a line
  `--- solWrk: <role> started <time> ---`; not a new file per run. The line also leaves the
  alternate screen, so a replay does not hide it.
- **Output log, `wrk down`:** keeps the log. Nothing deletes a log by age; only the size is
  capped. Taking a workload off the menu keeps its logs too, out of reach of the cockpit
  (`wrk logs` and the folder remain).
- **Output log, delete:** asks first; the log of a role that is being logged is emptied and
  goes on, not removed. There is no "delete all logs of the workload" in the cockpit, only
  `wrk logs --delete`.
- **Output log, when a change of the option applies:** at the next start or restart of a
  role, in both directions. A running role is never piped or unpiped behind your back.
- **Output log, the mark:** `log` on a role comes from tmux (`pane_pipe`), not from the
  file, so a pipe you opened by hand in tmux shows it too. The workload's badge is solid
  while a role is logged, dashed when the option is on and none is.
- **Output log, the view:** replayed into an xterm.js terminal without input, not stripped
  to text. Not live: **Reload**, and a new read when the role starts or stops. A
  full-screen program replayed at another panel size can look out of place.
- **Output log, how much is read:** the newest 1 MB, cut at a line; **Show more** reads up
  to 8 MB. More than that is read with `less -R` on the files.
- **Output log, the API:** the role of `…/log/:role` must be an id, not a role of the file
  as it is now, so the log of a role that was renamed away can still be read and deleted
  by its old id.
- **Output log, a failure to write:** the role starts without a log and `wrk` says why; it
  does not refuse to start.
- **Add a front, where:** only on a role that already has `fronts`. A role without them is
  not turned into a worker role from the tree, since that renames it (`worker` becomes
  `worker-<front>`) and leaves its running session behind. So the demo workload, whose
  worker has no fronts, does not show the entry.
- **Add a front, the name:** the front rule of the workload file (24 characters), and also
  refused when it differs from a front of the role only in capitals, which the file itself
  would allow.
- **Add a front, the default set:** a box in the dialog, on by default. Off writes
  `default_up` with the fronts there were, when the key was missing.
- **Add a front, what is asked:** the name and that box, nothing else; a front has no
  settings of its own in the workload file.
- **Add a front, the text of the file:** a `fronts` list on one line is replaced in the
  text itself, so nothing else moves. A list over several lines, and a new `default_up`
  key, go through the YAML document as in the Config forms: comments stay, their columns
  and the spacing of one-line lists may change.
- **Add a front, a start that fails:** the answer is still a success, with a red note; the
  front stays in the file. It is not taken back out by itself.
- **Add a front, running agents:** they are not restarted, so `{{fronts}}` and
  `{{workers}}` in their prompts are those of their start. The dialog says so.
- **Remove front:** included. Stops first, then writes; refuses the last front. The output
  log of the removed role stays in the state folder, out of reach of the cockpit and of
  `wrk logs`; its board tasks stay too.
- **Team actions, "Start all":** every role that is not running, also outside the default
  set. "Start default roles…" stays in the menu, but only for a workload that has a role
  outside the default set. Start all asks too, though it ends nothing.
- **Team actions, "Restart all":** only roles that have a session, running or exited. It
  does not start the others, unlike `wrk restart <role>` on a role that is not running.
- **Team actions, the old entry:** "Stop the whole workload…" is now "Stop all…", through
  the new route.
- **Team actions, pinned roles:** no exception; `pin` only places a role in a layout.
- **Team actions, where:** the workload's `⋯` and right-click menu only; no button in the
  top or bottom bar.
- **Team actions, progress:** a mark on the workload (`restarting 2/5`), sent to every
  browser; no bar and no log of the steps. The result is a short note, or a dialog with
  one line per role when one failed.
- **Team actions, one role fails:** the others are still done; nothing is rolled back.
- **Team actions, one at a time:** per workload, and a second one is refused (409), not
  queued. Add and remove front, and a `wrk up` / `wrk down` of the cockpit without roles,
  count as such an action. A single-role start, stop or restart does not, and `wrk` run in
  a shell is not held back by it.
- **Team actions, time limit:** the runner is stopped after 120 s; a single-role action
  keeps its 30 s.
- **`wrk --all`:** lists only the roles it touched, where `wrk down` without it lists every
  role. `--json` is not in `wrk help` beyond the reference page.
- **Shortcuts, the palette key:** Ctrl+Shift+K, not the Ctrl+Shift+P of editors, because
  Firefox keeps Ctrl+Shift+P for itself. In Chrome, P can be added on the Config page.
- **Shortcuts, how many defaults:** eight combos, all Ctrl+Shift. Help, Config, Skills,
  the flow view, the layouts, the team actions and the notifications switch have a command
  but no default; they are reached through the palette.
- **Shortcuts, the board on G:** B is bound by Claude Code and by the browser's bookmarks
  bar.
- **Shortcuts, where they are stored:** one file of the local layer only
  (`shortcuts.yaml`); no general layer in git, and nothing per browser.
- **Shortcuts, when a change counts:** after **Save**, like every Config form, not at the
  moment a combo is recorded. Another browser gets it when its page is loaded again.
- **Shortcuts, which key a letter is:** the letter the key types on a Latin layout
  (`event.key`), the US position otherwise and for digits and punctuation (`event.code`).
- **Shortcuts, Mac:** the same Control+Shift defaults; there is no "Cmd on a Mac" form.
- **Shortcuts, risky combos:** a combo without Ctrl, Alt or Super and one the browsers
  keep are refused; plain Ctrl or Alt combos, and ones a single browser or Claude Code
  uses, are accepted with a warning that stays on the page.
- **Shortcuts, a taken combo:** the page offers "Move it here"; a file that gives one combo
  to two commands is refused on save, and when written by hand the first command of the
  list keeps it.
- **Shortcuts, in a text field:** they work there, except combos the field needs itself
  (arrows, Home, End, Backspace, Delete, Enter, Tab, Space, Ctrl with A C V X Y Z).
- **Shortcuts, behind a dialog:** none acts while a dialog is open.
- **Shortcuts, named layouts:** no command per named layout (the names are the user's);
  they are palette rows. The four bottom-bar layouts have commands without defaults.
- **Shortcuts, no chords:** one combo per press; no two-step sequences such as Ctrl+K Ctrl+S.
- **Palette, the list:** at most 60 rows; commands first, then roles, then the rest.
- **Bottom bar:** shows the palette's keys as a small hint.
- **Help drawings:** drawn by the Help view from a fenced `keyboard` block, since the
  manual's sanitizer removes images and SVG; outside the cockpit the block reads as a list.
- **E2E, one cockpit per spec file:** not one for the whole run from the global setup. The
  global setup only makes the run's folder and checks the build; the global teardown ends
  what a killed worker left. So a spec can have its own workload file (the output log) and
  no spec sees the layouts, shortcuts or roles of another.
- **E2E, one file at a time:** `workers: 1`, about two minutes in all. Two workers work on
  a local disk; on NFS the tmux steps of several files at once get slow.
- **E2E, no retries:** a test that needs a second try fails. Tests of one file that build
  on each other (lifecycle, named layouts, output log, team) run in order as `serial`.
- **E2E, which Chromium:** the full Chromium in its new headless mode (`channel:
  'chromium'`), not the headless shell, which refuses the notification permission.
- **E2E, where the results go:** `tests/e2e/test-results/` in the repository, in
  `.gitignore`; a trace and a screenshot for a failed test only. The run's cockpits live
  under the system's temporary folder.
- **E2E, the build:** `npm run test:e2e` runs `npm run build` first, so it writes `dist/`
  and `frontend/dist/` of this folder, which a cockpit served from here then uses.
- **E2E, test ids:** added only where no role or label fits: `role-<id>` (with
  `data-runtime`) and `workload-<id>` in the tree, the terminal id on a terminal panel,
  `exited-strip`, `toast`. Menus, the questions and two dialogs got ARIA roles instead
  (`menu` / `menuitem`, `alertdialog`, `dialog`), and the `⋯` of a workload a label.
- **E2E, "in the background":** the notifications spec sets what `document.hasFocus()`
  answers; headless Chromium cannot put a tab in the background. The permission and the
  `Notification` constructor are the browser's own.
- **E2E, "the same place":** a panel counts as back where it was within two pixels;
  Dockview rounds the split sizes anew when it rebuilds an arrangement.
- **E2E, typecheck:** `npm run typecheck` now also checks `tests/e2e` (its own
  `tsconfig.json`); the vitest files are still not type-checked.
- **Exited without a status:** when tmux shows a dead pane with neither exit code nor time,
  `listPanes` runs `run-shell -b true` on the socket once per start of that pane and reads
  again for at most 150 ms. The time of death is then the time of that collection.
- **Output log, the start line:** begins with `?1047l` now. Logs written before keep their
  `?1049l` lines and replay as before; nothing rewrites them.
