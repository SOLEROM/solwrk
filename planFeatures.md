# solWrk — planFeatures: what is still missing

**Status:** list for decision, 2026-11-25. Nothing here is built.

**How it was made.** The current code was compared against `plan0.md`, `plan1.md`, the
stages in `ref0Gpt.md`, and the three mockups in `mockups/`. Each section is one feature:
what it is, what exists today, what it costs, and what it depends on.

**How to use it.** Mark one box in each `Decision` line. Sizes are rough estimates:
**S** = an hour or two, **M** = about half a day, **L** = a day or more.

Three groups:

- **A (1–10)** — shown in the mockups, not built.
- **B (11–21)** — written in the plans, not built.
- **C (22–30)** — in neither; ideas worth considering.

**Suggested order.** Section 11 first: hook-based activity unlocks 1, 15 and 23, and makes
the red "needs you" blink reliable. Sections 2–10 are small and can go in one pass after it.

---

# A. Shown in the mockups, not built

## 1. Real activity states (working / idle / needs you)

The mockups show a badge per role: `working`, `idle` or `needs you`. Today the tree shows
`quiet` or `active`, taken from whether the pane printed anything in the last few seconds,
plus `needs you` read from the screen. So a role that prints a spinner counts as active,
and a role that thinks silently counts as quiet.

A true working/idle state needs a signal from Claude itself, which is section 11.

- Size: S once section 11 exists; not possible without it.
- Depends on: 11.
- Decision: [ ] build  [ ] skip  [ ] later

## 2. Panel header details

In the mockups each terminal tab carries more than the role name:

- a subtitle ("manager console", "front: gateway", "shell");
- a `PINNED` badge on pinned roles;
- a runtime dot (green, red, hollow) in the tab;
- maximize and hide buttons at the right of the header.

Today the tab shows the name and a close button. Maximize exists only in the right-click
menu of the tree.

- Size: M (a custom Dockview tab component).
- Depends on: nothing.
- Decision: [ ] build  [ ] skip  [ ] later

## 3. "Copy attach command" in the role menu

A menu entry that copies `wrk attach <workload> <role>` to the clipboard, so you can paste
it into a normal terminal and attach there.

- Size: S.
- Depends on: nothing. The clipboard needs a secure context: fine on `127.0.0.1`, needs a
  fallback on a `--public` plain-HTTP address.
- Decision: [ ] build  [ ] skip  [ ] later

## 4. "Hide panel" as its own action

The mockups separate *hide* (the panel leaves the layout, the role stays listed as hidden
and comes back in the same place) from *close*. It appears in the role menu and as a button
on the "not running" placeholder. Today there is only close, which detaches.

- Size: S–M (depends on how much "comes back in the same place" matters).
- Depends on: nothing.
- Decision: [ ] build  [ ] skip  [ ] later

## 5. Exited-role overlay

When a role exits, the mockup keeps its last screen readable and adds a line below it:
"Exited — the session is kept so you can read the last screen", with a "Restart role…"
button inside the panel. Today the tree shows the role as exited and the restart is in the
right-click menu.

- Size: S.
- Depends on: nothing.
- Decision: [ ] build  [ ] skip  [ ] later

## 6. Top bar

The mockup's top bar has three things the real one lacks:

- a `project / workload` breadcrumb for the selected workload;
- "6 of 7 roles up · 1 exited" for the selected workload (today the counts cover all
  workloads together);
- a chip with the address and "signed in".

- Size: S.
- Depends on: nothing.
- Decision: [ ] build  [ ] skip  [ ] later

## 7. Findings extras

Three things in the Knowledge mockup:

- "Findings (3 unfiled)" in the tree: how many findings the scribe has not yet filed;
- a line under each finding's title: "written by wrk-gateway · not yet filed by scribe";
- Findings, Reports and Diary opening as tabs of one panel group.

The first two need a rule for what "filed" means and who wrote a file. Neither is recorded
anywhere today. Options: a front-matter field the worker and scribe write, or the board
row's `owner` and `result` fields. This is a small design decision before any code.

- Size: S for the tabs; M for unfiled and written-by, plus prompt changes in the role library.
- Depends on: a decision on how "filed" is recorded.
- Decision: [ ] build  [ ] tabs only  [ ] skip  [ ] later

## 8. Board footer

The mockup ends the board with one line: "ops/board/queue.jsonl · 23 rows folded to 6 tasks
· 1 malformed row skipped (line 17) · updated 16:44:02". Today the header shows the path,
counts per status and a count of malformed rows. Missing: the raw row total, the line
number of each malformed row, and the time of the last change.

- Size: S (the fold must return line numbers of skipped rows).
- Depends on: nothing.
- Decision: [ ] build  [ ] skip  [ ] later

## 9. "Stopped" badge on a workload

A workload with no role running shows a `stopped` badge beside its name in the tree. Today
it shows a count such as `0/8 up`.

- Size: S.
- Depends on: nothing.
- Decision: [ ] build  [ ] skip  [ ] later

## 10. Status bar hints

Two small texts at the right of the bottom bar: "layout saved" after a save, and
"input → focused panel only", which tells the operator that typing never goes to several
terminals at once.

- Size: S.
- Depends on: nothing.
- Decision: [ ] build  [ ] skip  [ ] later

---

# B. In the plans, not built

## 11. Hook-based activity collector

`plan1.md` §6. When enabled for a workload, `wrk launch` passes Claude a generated settings
file. Its hooks append one short line per event (prompt submitted, tool call, stop,
notification) to `~/.local/state/solwrk/activity/<workload>/<role>.jsonl`. The cockpit
tails those files and shows working / idle / attention.

Why it matters: "needs you" today is a reading of the terminal screen
(`shared/src/attention.ts`), which breaks when Claude changes how it draws a prompt. A hook
is a signal from Claude itself. It also gives the data for sections 1, 15 and 23.

Rules from the plan: hooks never block, never read prompts or tool payloads, and are not
part of `SendMessage`. With hooks off, activity stays as it is now.

- Size: L. Needs a test on this host of which hook events fire, especially when a peer
  message wakes an idle agent (section 20).
- Depends on: 20 (the hook check).
- Decision: [ ] build  [ ] skip  [ ] later

## 12. Named user layouts

The plans call for user-defined presets beside the built-in ones. Today each workload has
one saved slot ("Save layout" / "Load saved"). This would let you save several layouts
under names of your own, list them in the bottom bar, rename and delete them.

- Size: M.
- Depends on: nothing.
- Decision: [ ] build  [ ] skip  [ ] later

## 13. Terminator view (`wrk gui`)

Stage 4. One Terminator window with a native pane per role, each pane running
`wrk attach <role>`. It reuses the layout generator in `reference/demoRef1-ops/lib/`. For
working without a browser but with more than one role on screen.

- Size: M.
- Depends on: Terminator installed.
- Decision: [ ] build  [ ] skip  [ ] later

## 14. mainBench dock and four-theme parity

Stage 4, `plan0.md` D6. Two parts:

- **Dock:** roster rows in `solBench/myApps.md`, `solBench/readme.md` and `bench.toml`, and
  the `bench-signal.js` embed so the cockpit sits in mainBench as a frame. The
  `frame_ancestors` setting for this already exists.
- **Themes:** the four bench themes (`dark`, `light`, `hc`, `green`). The cockpit has one
  dark theme, in both the CSS and the xterm.js palette.

- Size: S for the dock, M–L for the themes.
- Depends on: nothing. Applies only on a solBench host.
- Decision: [ ] build both  [ ] dock only  [ ] skip  [ ] later

## 15. Notifications

Stage 4. A browser notification (and optionally a sound or a tab-title mark) when a role
needs you or exits, so you learn of it while the cockpit tab is in the background.

- Size: S–M.
- Depends on: works with today's screen-based "needs you"; more reliable after 11. Browser
  notifications need a secure context, so they work on `127.0.0.1` but not on a
  `--public` plain-HTTP address.
- Decision: [ ] build  [ ] skip  [ ] later

## 16. tmux Control Mode discovery

Stage 4. The registry asks tmux every two seconds which sessions exist. Control Mode is a
standing connection on which tmux reports changes as they happen, so the tree would update
at once and the polling would stop.

- Size: L. The plan says to do this only if polling proves too slow.
- Depends on: nothing.
- Decision: [ ] build  [ ] skip  [ ] later

## 17. Electron wrapper

Stage 4. The cockpit as a desktop window instead of a browser tab: its own window, no
sign-in link to copy, keyboard shortcuts the browser otherwise takes.

- Size: L, and a new build target to maintain.
- Depends on: nothing.
- Decision: [ ] build  [ ] skip  [ ] later

## 18. End-to-end browser tests

`plan1.md` §8 lists end-to-end tests under `tests/`. The suite has unit and integration
tests (real tmux, a fake `claude`), but nothing drives the browser. Candidates: sign in,
open a role, type and see output, apply a preset, reload and get the layout back, start
and stop a role from the menu.

- Size: M–L (Playwright, a new dev dependency).
- Depends on: nothing.
- Decision: [ ] build  [ ] skip  [ ] later

## 19. No-host-paths test

`plan0.md` D6 and the bench rules: no file in the repository may carry a host path as a
literal. Most bench repos pin this with `tests/test_no_host_paths.py`; solWrk has no
equivalent.

- Size: S (one vitest file).
- Depends on: nothing.
- Decision: [ ] build  [ ] skip  [ ] later

## 20. Stage 0 checks with real Claude sessions

Not a feature but an open debt: three things the design rests on were never run on this
host (`README.md`, "Not verified yet"):

- that `SendMessage` wakes an idle peer started with `--name` and a shared permission mode;
- whether two running workloads may both have an agent named `mgr` (if not, `name_prefix`
  must be enforced, which would be a small code change);
- which hooks fire on a prompt, a tool call, a stop and a peer-message wake.

Each needs real Claude sessions and so spends tokens. The result of the third decides
whether section 11 can be built as planned.

- Size: M, mostly manual, with a written result per check.
- Depends on: nothing.
- Decision: [ ] do  [ ] skip  [ ] later

## 21. Schema library and React Arborist

The plan named a schema library for `workload.yaml` and React Arborist for the tree. Both
were written by hand instead, and the README records it. Both work. The gap shows only if
you want what the libraries bring: keyboard navigation, drag-and-drop and virtualization
in the tree, or a published JSON schema for editors.

- Size: M each, with no visible change for the operator.
- Depends on: nothing.
- Decision: [ ] build  [ ] skip (keep hand-written)  [ ] later

---

# C. In neither, worth considering

## 22. Board filter, sort and search

The board panel is a fixed table in fold order. Add: click a column header to sort, filter
by status, front or owner, and a search box over id, title and objective. Useful once a
ledger passes a few dozen tasks.

- Size: M.
- Depends on: nothing.
- Decision: [ ] build  [ ] skip  [ ] later

## 23. Live message traffic in the Flow view

The Flow view draws who *may* message whom, read from the role prompts. It does not show
messages actually sent. With hook data, an edge could light up when a `SendMessage` goes
from one role to another, and a counter could show how many went each way.

- Size: M after 11.
- Depends on: 11. It would record that a message was sent and to whom, not its text.
- Decision: [ ] build  [ ] skip  [ ] later

## 24. Search

Two separate searches:

- across the state folders: find a word in all findings and reports of a workload;
- inside a terminal: find text in a panel's scrollback (xterm.js has a search addon).

- Size: S for the terminal, M for the files.
- Depends on: nothing.
- Decision: [ ] build both  [ ] terminal only  [ ] files only  [ ] skip  [ ] later

## 25. Clickable URLs and easier copy in terminals

URLs in terminal output are plain text, and selecting text needs Shift held because tmux
has the mouse. Add the xterm.js web-links addon (click to open in a new tab), and a simpler
copy path, for example copy on select while Shift is held or a "copy screen" menu entry.

- Size: S.
- Depends on: nothing.
- Decision: [ ] build  [ ] skip  [ ] later

## 26. Per-role output log

After `wrk down` the terminal history is gone. With tmux `pipe-pane`, each role's output
could be written to a file under the state directory, to read back later in a panel.

Against it: `plan0.md` §6 says "don't log terminal contents or secrets". A log would hold
everything an agent printed, including anything sensitive. If built, it should be off by
default, set per workload, with a size limit.

- Size: M.
- Depends on: a decision to relax that rule.
- Decision: [ ] build  [ ] skip  [ ] later

## 27. Workload-level actions in the UI

Changes that today mean editing YAML or using the command line:

- add a front to a worker role from the tree (writes the workload file, then starts it);
- start, restart or stop the whole team with one confirmed action.

(`wrk add` exists, but it only puts a workload file on the menu; it does not add a front.)

- Size: M.
- Depends on: nothing. The Config view already writes workload files safely.
- Decision: [ ] build  [ ] skip  [ ] later

## 28. More skills

The Skills view ships one skill, `new-workload`. Candidates, each a folder in `skills/`:

- add a role to an existing workload;
- write or improve a role prompt;
- summarize the board and findings into a status report;
- review a workload file for mistakes (missing state keys, mixed permission modes).

- Size: S–M per skill, mostly prompt writing.
- Depends on: nothing.
- Decision: [ ] build (which: ____)  [ ] skip  [ ] later

## 29. Keyboard shortcuts and command palette

Jump to a role by typing its name, cycle through panels, switch presets, open Board or
Help, all without the mouse. A palette (one shortcut, then type) is the usual form.

The difficulty: a focused terminal takes almost every key, so the shortcuts must be few
and must not collide with Claude's or tmux's own.

- Size: M.
- Depends on: nothing.
- Decision: [ ] build  [ ] skip  [ ] later

## 30. Cost, token usage and uptime per role

Show per role how long it has been up and, for Claude roles, what it has spent. Uptime is
easy (tmux knows when the session was created). Cost is harder: it needs a source such as
Claude's status-line data or its session files, and how stable those are is unknown.

- Size: S for uptime; M–L for cost, after a check of what Claude exposes.
- Depends on: nothing for uptime; an investigation for cost.
- Decision: [ ] build both  [ ] uptime only  [ ] skip  [ ] later
