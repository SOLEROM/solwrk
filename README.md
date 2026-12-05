# solWrk

> [!WARNING]
> **🚧 ALPHA — WORK IN PROGRESS 🚧**
>
> solWrk is an **alpha version, still in active development**. Features, configuration
> keys, the workload file format and the HTTP API may change or break between commits
> without notice. Expect rough edges and bugs, and do not rely on it for anything critical
> yet.

Run a standing team of terminals — Claude Code agents and plain shells — from one
`workload.yaml`, and watch them in a dockable browser cockpit.

Two parts, usable separately:

- **`wrk`, the runner.** Reads a workload file and keeps each role in its own tmux session.
  Works with no GUI.
- **The cockpit.** A local web workbench that attaches to those tmux sessions: a tree of
  workloads and roles, live terminals you can split, tab and maximize, and read-only views
  of the task board and findings.

The rule throughout: **the cockpit owns the views, tmux owns the running terminals, the
runner owns lifecycle, and the project owns its files.** Opening, closing or moving a panel
never starts or stops anything.

The design is in `plan1.md`. `reference/` holds the hand-built example this generalizes.

## Install

Needs Node 20 or newer (22 recommended), npm, tmux 3.2 or newer, and `flock` (part of
util-linux; the board and `wrk up`/`restart`/`down` lock with it). Claude roles need the
`claude` command; shell roles do not.

```
./install.sh          # check prerequisites, npm ci, build, link `wrk` into ~/.local/bin
./install.sh --test   # the same, then run the test suite (starts no real agents)
```

The folder is self-contained. To use it on another host, copy it there (without
`node_modules/` and `dist/`) and run `./install.sh`.

## Quick start

```
wrk check workloads/orchard/workload.yaml    # validate, and print what it expands to
wrk up    workloads/orchard/workload.yaml    # start the default roles (real Claude agents)
wrk status orchard                           # the folded board, and each role's state
wrk attach orchard mgr                       # plain tmux attach; detach with Ctrl-b d
./run.sh                                     # start the cockpit; open the printed link
wrk down orchard                             # stop the team; files and the board stay
```

`wrk up` starts real Claude sessions, each with a boot turn. Agent names (`--name`) are the
role ids, so two workloads that both have a `mgr` cannot run together unless one sets
`name_prefix`: `wrk up` refuses the second `mgr` (see "Checked with real Claude sessions").

## The workload file

```yaml
name: orchard                      # workload id
root: .                            # working directory of every role, relative to this file
name_prefix: ""                    # optional; prepended to every agent --name
activity_hooks: false              # true: agents report working / idle / needs you (see help)
output_log: false                  # true: keep what each role prints in the state folder (see help)
output_log_max_kb: 4096            # the most disk one role's log may take
defaults:
  kind: claude                     # claude | shell
  permission_mode: acceptEdits     # must be one class for the whole team
  tools: [Bash, Read, Write, Edit, Grep, Glob]
  model_source: claude             # or `local`: a model of the local model server (Ollama)
  model: null
board:                             # optional task ledger (append-only JSON Lines)
  file: ops/board/queue.jsonl
  fields: [id, title, objective, target, status, owner, priority, depends_on, acceptance, why, result, ts]
  status_enum: [open, claimed, blocked, done, dropped]
  front_field: target              # the field `wrk next <front>` filters on
  columns: [status, priority, target, objective, id, title]
  fenced: false                    # true: checked task operations, events and recovery
                                   # (needs activity_hooks: true; see help/guide/board.md)
state:                             # read-only folders the cockpit may show
  findings: ops/findings
  reports: ops/reports
roles:
  - id: mgr
    prompt: builtin:mgr            # from runner/roles/, or a path to your own file
    boot: builtin:mgr              # opening turn: builtin, a file path, or inline text
    pin: true                      # keeps the left column in layout presets
  - id: ask
    prompt: builtin:ask
    tools: [Bash, Read, Grep, Glob]
  - id: wrk
    prompt: builtin:worker
    boot: builtin:worker
    fronts: [gateway, ingest]      # expands to wrk-gateway, wrk-ingest
    default_up: [gateway]          # which of them `wrk up` starts without being named
  - id: logs
    kind: shell
    command: "tail -F var/app.log" # omit for an interactive login shell
presets:
  - { name: "Manager focus", layout: mgr-wide }   # mgr-wide | grid | all | knowledge
```

An optional `loop:` block runs the team with nobody at the terminals (a Ralph loop):
`wrk loop` gives the manager one more turn while the goal is not reached and the whole
team is idle, and ends with status 0 or 1. The goal is the board (no task open or claimed),
an `until` command that exits 0, or both; `max_iterations` and `max_minutes` bound it. See
`help/guide/loop.md`.

A mistake is reported with the file and line, for example
`workload.yaml:14: roles[2].kind must be one of: claude, shell`.

Prompts and boot turns are templates. Variables: `{{workload}}`, `{{role}}`, `{{name}}`,
`{{front}}`, `{{fronts}}`, `{{mgr}}`, `{{scribe}}`, `{{ask}}`, `{{workers}}`, `{{team}}`,
`{{board_file}}`, `{{board_fields}}`, `{{status_enum}}`, `{{front_field}}`, and one per
`state` key. An unknown variable is an error. The built-in prompts use `{{findings}}` and
`{{reports}}`, so a workload that uses them must declare those two `state` keys.

Three examples ship in `workloads/`: `demo` (the smallest team: one manager and one
worker, with its own short prompts and three harmless tasks — start here), `orchard` (the
reference team) and `docs-km` (a different team from the same machinery, with
`name_prefix` and a different board field).

To try the demo:

```
wrk up workloads/demo/workload.yaml    # starts demo-mgr and demo-worker (real Claude sessions)
./run.sh                               # open the link; "demo" is in the tree
```

Then type "go" in the manager's terminal. It dispatches the three tasks to the worker one
at a time; results land in `workloads/demo/findings/` and `reports/summary.md`.
`wrk down demo` stops both.

## `wrk` commands

```
wrk ls                               workload files under this directory, and known ones
wrk up      [workload] [roles…]      start missing roles (the default set if none named)
wrk down    [workload] [roles…]      stop the named roles, or the whole workload
wrk restart [workload] roles…        respawn roles in place
wrk up|restart|down [workload] --all the whole team: start every role that is not running,
                                     respawn or stop every role that has a session
wrk attach  [workload] role          attach this terminal to a role
wrk status  [workload]               the folded board, and each role: up / exited / missing
wrk task ID key=value …              append a row to the board ledger
wrk next [front]                     the top open, dependency-clear task
wrk fold                             the folded board as JSON
wrk claim | complete | fail | release | cancel | reopen | events | reconcile
                                     a fenced board (board.fenced: true): checked task
                                     operations, events and recovery; see help/guide/board.md
                                     and help/guide/ipc.md
wrk task|next|fold --workload W …    the same on workload W (a file or a name), from any folder
wrk loop    [workload]               a workload with a `loop:` block: run it with nobody at the
                                     terminals until its goal is reached (help/guide/loop.md)
wrk logs    [workload] [roles…]      the output logs of the roles; --delete removes them
wrk check   [workload]               validate a workload file
wrk forget  [workload]               take a workload off the menu (the file stays)
```

`[workload]` is a path to a workload file or the name of one you have started before.
Without it, `wrk` uses `$WRK_FILE` (set inside every pane) or the `workload.yaml` found
from the current directory upward. Inside a pane `wrk` is on `PATH`, so agents run
`wrk status` and `wrk task t004 status=done` directly.

How it runs things:

- One tmux session per role, named `<workload>__<role>`, on a dedicated tmux socket
  (`tmux -L solwrk …`), so your own tmux is untouched. Identity is carried in tmux user
  options, not parsed from names.
- A Claude role is launched as
  `claude --name <name> --permission-mode <mode> --allowedTools <tools…> --append-system-prompt <prompt> [--model <m>] <boot turn>`.
- A role that exits stays visible as **exited**; `wrk restart` (or `wrk up`) respawns it.
- The board is append-only JSON Lines, folded by `id` with later rows winning. A malformed
  line is skipped and counted. `wrk task` rejects a `status` outside `status_enum`.

How the team talks (the full description is `help/guide/ipc.md`):

- **Messages.** Agents dispatch and reply with Claude's own `SendMessage`. solWrk does not
  carry or store them, and nothing depends on a message alone.
- **The ledger.** The board file is the only authority on a task. Every read-then-write
  runs under a kernel lock (`flock`) on `<state dir>/locks/board-<key>.lock`; a lock ends
  with its holder, so none is ever stale.
- **A fenced board** (`board.fenced: true`). Every row is an operation (`claim`,
  `complete`, `fail`, `release`, `cancel`, `reopen`) checked against the state the earlier
  rows left. A claim carries an attempt number and the role instance (`WRK_INSTANCE`, new
  on every start), so an old session or an old attempt cannot complete a task. A row that
  is not legal changes nothing and is reported as ignored.
- **Events.** What a role must hear about (a completion, a failure, a worker that went
  away, an API error) is written to `<state dir>/events/<key>.jsonl` and kept until the
  role acknowledges it with `wrk events --ack`. The runner types the line
  `[wrk] N unread events — run: wrk events` into an idle agent's pane to wake it.
- **Recovery.** `wrk reconcile` retires the claim of a role that is gone and offers unread
  events again. It runs after `wrk up`, `restart` and `down`, after a session ends, and
  once a minute in a `recon` shell role (`exec wrk reconcile --watch`).
- **tmux that does not answer** is "unknown", never "nothing runs": nothing is started,
  stopped or retired on it.

## The cockpit

```
./run.sh [--port N] [--public] [--skip-deps] [--rebuild] [--workload FILE]...
```

It listens on `127.0.0.1` only (port 6009, from `.port`) and prints a sign-in link. With
`--public` it listens on every network interface and prints one link per LAN address (see
"Security").

- **Tree (left).** Workloads and roles with a runtime dot (up, exited, not running) and an
  activity badge (`working`, `idle`, `needs you`) when the workload has `activity_hooks: true`,
  otherwise an output-based word (`active`, `quiet`). Click a role to open or focus its terminal. Right-click a role or a
  workload for panel actions, layouts, and start / restart / stop, each behind a
  confirmation. Workloads appear by themselves once started with `wrk up`.
- **Flow.** Under the roles of a workload, `flow` draws the team: who messages whom, who
  keeps the board, who uses which state folder. The links are read from the roles' prompts.
- **Roles.** Beside it, `roles` shows how each role is defined: name, permission mode,
  model, tools, and its boot turn and prompt with the variables filled in. Read-only.
- **Workspace.** Drag tabs to split or stack; maximize from the role's right-click menu. Closing a
  panel only detaches. "Hide panel" detaches too, marks the role as hidden in the tree, and a
  click there puts the panel back where it was. A role that is not running shows a
  placeholder with "Start role…" and "Hide panel".
- **Bottom bar.** Layout presets for the selected workload, then the layouts you saved
  under names of your own ("Save layout…"; apply, replace, rename and delete them there).
  The last arrangement is restored on reload.
- **Board and files.** Read-only: the folded ledger as a table, and the declared `state`
  folders with Markdown rendered inert (no scripts, images or working links). A search box
  in the files panel finds a word or a phrase in every state folder of the workload.
- **Other terminals.** Any other session on the solWrk socket, and on sockets listed in the
  config file.
- **Left menu.** One list: Workloads (with the tree), Skills, Config and Help. The last
  three each cover the workspace; the terminals stay attached underneath. Drag the bar
  beside the menu to resize it; "Collapse" turns it into an icon strip.
- **Skills.** Guided jobs for one Claude agent, one folder per skill in `skills/`. Set a
  skill's parameters and spin it: one Claude session in tmux, opened as a panel. The
  shipped skill `new-workload` interviews you and writes a checked `workload.yaml`.
  Nine more work on a team that exists, and are started from **Skills** in a workload's
  `⋯` menu: `add-role` (one more role), `plan-board` (an objective into board tasks),
  `review-workload` (a read-only review beyond `wrk check`), `tune-prompt` (one role's
  prompt, from evidence), `why-stuck` (why a role exited, hangs or keeps asking),
  `groom-board` (stale claims and broken rows), `triage-findings` (duplicates,
  contradictions, unfiled findings), `status-report` (a dated report) and `handoff` (a
  note before `wrk down`). A role's menu starts `tune-prompt` and `why-stuck` for that role.
  See `help/guide/skills-view.md`.
- **Config.** Every YAML file that configures solWrk, in three layers: General
  (`config/solwrk.yaml`, in git), Local (`~/.config/solwrk/`) and one file per workload.
  Each file is edited as a form or as raw YAML; the text is checked before it is saved,
  and a settings change applies without a restart. "New workload" creates a workload
  (its own folder with a `workload.yaml`, from a starting point) in the folder you name,
  by default the `workloads_dir` setting, or lists an existing workload file. Its
  starting point "An interview with Claude" spins the `new-workload` skill in that folder.
- **Help.** The manual: the Markdown pages in `help/`, shown as a tree with the open page
  beside it. It covers the app's logic and every setting. Pages are read from disk each
  time, so editing one needs no build and no restart (rules in `help/reference/manual.md`).

The mouse wheel scrolls tmux history. Drag to select text; it is copied to the clipboard
when you release the button, and a click with the middle button pastes it into a terminal.
Shift with a drag selects in the browser's terminal instead. "Copy screen" in a role's menu
copies with no drag. A click on an `http(s)` address opens it in a new tab.

Optional app settings, in two YAML files with the same keys: `config/solwrk.yaml` (general,
in git, every host) and `~/.config/solwrk/config.yaml` (local, this host). A local number
replaces the general one; a local list is added to it. Edit them in the Config view or by
hand:

```yaml
workloads: [/path/to/workload.yaml]   # always shown, running or not
workloads_dir: ~/teams                # where "New workload" creates one (default: workloads/ here)
extra_sockets: [default]              # other tmux sockets to list under "other terminals"
poll_ms: 2000                         # how often tmux is asked which roles run
active_within_s: 4                    # output within this many seconds means "active"
terminal_font_size: 13                # terminal panels in the browser
terminal_scrollback: 2000
frame_ancestors: [http://127.0.0.1:6050]   # origins allowed to embed the cockpit in a frame
allowed_hosts: [mybox.lan]            # with --public: extra names this machine is reached by
```

### Run as a service

```
deploy/systemd/install.sh              # systemd user service `solwrk`, started with --public
deploy/systemd/install.sh --local      # the same, on 127.0.0.1 only
deploy/systemd/install.sh --print      # show the unit; change nothing
deploy/systemd/install.sh --uninstall
```

Run it from a shell where `node`, `tmux` and `claude` are found: that shell's `PATH` is
written into the unit. Stop a `./run.sh` that is open in a terminal first, since both use
the port in `.port`. The sign-in link is in the journal:
`journalctl --user -u solwrk -n 20`. Stopping or restarting the service never stops a
role (the unit uses `KillMode=process`); roles stop with `wrk down`.

### Security

A terminal endpoint is shell access. The backend therefore:

- binds loopback only by default. `./run.sh --public` binds every interface for use on a
  trusted LAN: the token, `Host` and `Origin` checks stay, but the traffic is plain HTTP,
  so anyone who can read the network sees the token and every keystroke. Over a network
  you do not trust, keep the default and use `ssh -L 6009:127.0.0.1:6009 host`;
- requires the access token on every API request and WebSocket. The token is in
  `~/.config/solwrk/token` (mode 0600) and the printed link carries it; the browser keeps
  it in storage scoped to the cockpit's own origin and sends it as a header. No cookie is
  used, because cookies are shared by every port of `127.0.0.1` and another local web app
  could replay one. Delete the token file and restart to rotate it. Wrong tokens are rate
  limited;
- checks `Host` (only `127.0.0.1` / `localhost`; with `--public` also this machine's own
  addresses, its host name and `allowed_hosts`; this stops DNS rebinding) and requires
  `Origin` to be the cockpit itself on every state-changing request and WebSocket;
- refuses to be framed by other origins unless they are listed under `frame_ancestors`
  in the config file;
- starts and stops roles only by running `wrk` with a fixed verb and ids checked against
  the loaded workload;
- reads project files only inside the declared roots and the workload root after resolving
  symlinks, serves no hidden files, and has no route that writes them;
- writes only configuration: the general settings file, a YAML file directly in the local
  config folder (never the token, never through a symlink), and a workload file it has
  already loaded, each checked before it is saved.

One deliberate deviation from `plan0.md` §6 ("don't log terminal contents or secrets"),
decided on 2026-11-26: a workload file may set `output_log: true`. Then everything its
roles print is written to `~/.local/state/solwrk/logs/<workload>/<role>.log` (folders 0700,
files 0600, capped per role by `output_log_max_kb`, newest output kept), to be read after
`wrk down`. It is off by default; without the option nothing is piped and no file is
written. A logged role is marked `log` in the cockpit. See the Security page of the manual.

The sign-in link is printed to the terminal (and to the journal if you run the cockpit as
a service), and stays in the browser history; treat both like a password.

## Layout of this folder

```
shared/      workload spec, board engine (board, boardops), events, lock, tmux access, wire types
runner/      the wrk CLI, fenced-board commands, reconcile, the role prompt library (runner/roles), tmux.conf
backend/     auth, session registry, PTY broker, lifecycle gateway, file views
frontend/    tree, Dockview workspace, xterm.js terminals, board and file panels
workloads/   examples: demo, orchard, docs-km
tests/       unit and integration tests (real tmux on a throwaway socket); tests/e2e: the browser suite
install.sh   set up on a host        run.sh   start the cockpit
deploy/      systemd user service: deploy/systemd/install.sh
help/        the manual shown by the cockpit's Help view (Markdown)
config/      solwrk.yaml: the general app settings (the local layer is ~/.config/solwrk/config.yaml)
reference/   the vendored example    plan0.md, plan1.md, ref0Gpt.md   design history
```

Environment variables: `SOLWRK_TMUX_SOCKET` (default `solwrk`), `SOLWRK_CONFIG_DIR`,
`SOLWRK_STATE_DIR`, `SOLWRK_GENERAL_CONFIG`, `SOLWRK_CLAUDE` (the `claude` binary to launch).

## Tests

```
npm test
```

Covers the board fold (including identical folds to the reference `board.sh`), the spec
and its error messages, `wrk` against a real tmux server, and the backend: the auth gate,
discovery, lifecycle validation, terminal input and output, memory under an output flood,
file confinement, the manual (every page loads and every link between pages resolves), the
config layers (what may be saved, what is refused, that the token is out of reach), the output log (off: no pipe and no file; on: output lands in the file, the size limit holds, the route is behind the token and takes only ids), and that stopping the backend leaves every role running. A fake `claude`
stands in for the real one, so no agent is started. `tests/no-host-paths.test.ts` fails when
a file of the repository (tracked, or new and not ignored) carries a host path as a literal.

`npm test` needs no browser. The cockpit itself, as a user meets it in the browser, is
tested by a second suite:

```
npm run test:e2e                          # builds, then runs every spec in headless Chromium
npx playwright test -c tests/e2e/playwright.config.ts 09-board      # one spec file, after a build
npx playwright test -c tests/e2e/playwright.config.ts --headed      # watch it
npx playwright show-trace tests/e2e/test-results/<test>/trace.zip   # what a failed test did
```

It is Playwright (`@playwright/test`, a dev dependency) with the Chromium that belongs to
that version. If the browser is not on the host yet: `npx playwright install chromium`
(it goes to `~/.cache/ms-playwright`, not into this folder). tmux must be installed.

Each spec file under `tests/e2e/specs/` starts a cockpit of its own
(`tests/e2e/support/cockpit.ts`): the built backend on a free port, with its own state
folder, config folder and token, general settings file, tmux socket (`solwrk-e2e-…`), a
scratch workload in a temporary folder, and the fake `claude`. All of it is in one folder
under the system's temporary folder and is removed at the end; the tmux servers it started
are ended, and no other. Your own cockpit, `~/.config/solwrk`, your layouts, the `solwrk`
tmux socket and the workload files of this repository are never read or written. The
build is the one exception: `npm run test:e2e` runs `npm run build`, as `npm test` runs
the node build, so a cockpit served from this folder gets the new files.

What the specs cover: sign-in and the refusals without the token; a terminal (open a
role, type, see the output); the built-in layouts and their return after a reload; start,
stop and restart from the menu, the exited strip; the find bar, a link click, copy on a
drag and paste on a middle click; hide and show a panel in its place; named layouts; notifications and the
title count; the board's sort, filters and search; the search across the state folders;
the output log; the team-wide actions and the fronts; the keyboard shortcuts, the
palette, rebinding, and the keyboard drawings of the manual. The tests wait for
conditions, never for a fixed time, and run one file at a time; a trace and a screenshot
are kept for a failed test only, in `tests/e2e/test-results/` (not in git).

Two things are set by hand where headless Chromium has no equivalent, and nowhere else:
the notifications spec decides what `document.hasFocus()` answers, since a headless page
is never "in the background", and wraps the browser's own `Notification` to write down
what was shown.

## Checked with real Claude sessions

Run on this host on 2026-11-26 with Claude Code 2.1.332, two workloads on a throwaway tmux
socket:

- **`SendMessage` wakes an idle peer.** A role launched by `wrk` with `--name` and the
  shared permission mode received a peer's message while idle and answered it.
- **Two agents may not share a name.** With an `aa` in each of two running workloads,
  `SendMessage(to="aa")` was not delivered: the tool answered "2 agents are named 'aa'"
  and asked for a session ref. Names are shared by all Claude sessions of the user on the
  host. So give every workload a `name_prefix`. `wrk up` and `wrk restart` refuse an agent whose
  name already runs in another workload on the solWrk socket; sessions started outside
  solWrk are not seen.
- **Hooks.** A typed prompt and a peer's message both fire `UserPromptSubmit`; a tool call
  fires `PreToolUse` and `PostToolUse` (`PostToolUseFailure` when refused or interrupted);
  a permission or question dialog fires `PermissionRequest` at once and a `Notification`
  about six seconds later; the end of a turn fires `Stop`. Esc in the middle of a turn
  fires nothing. Activity hooks (`shared/src/activity.ts`) are built on exactly this.

- **API errors.** Checked on 2026-11-30 with a request that Fable 5.2's safeguards flag.
  Headless (`claude -p`), the turn ends with `StopFailure`: `error` is `invalid_request`
  and `last_assistant_message` holds "API Error: Fable 5.2's safeguards flagged this
  message …". In an interactive session no `StopFailure` fires: the dialog "Session
  paused" opens, and about ten seconds later a `Notification` (`permission_prompt`,
  message "Session paused"). `wrk role-failed` takes both and tells the manager
  (help: workload file, "When an agent stops on an API error"). The live test is
  `SOLWRK_LIVE=1 npx vitest run tests/failure.live.test.ts`.

## Not verified yet

- behavior of Claude's full-screen UI in the cockpit beyond what tmux guarantees;
- the three checks above on any other Claude Code version.

Differences from `plan1.md`:

- Hook-based activity is opt-in per workload (`activity_hooks: true`). Without it the
  activity word in the tree is **output-based** (`active` = the pane printed in the last
  few seconds). The cockpit reads the hook files on each poll instead of watching them.
- The tree is hand-written instead of React Arborist; the spec validator is hand-written
  instead of a schema library.
- A mainBench dock and a Terminator view (plan Stage 4) are not built.
- A tmux built with libutempter (the tmux 3.4 of Debian and Ubuntu) can miss the end of a
  pane's process when the pane's terminal closes at the same moment: the pane is then dead
  for tmux, with no exit code and no time of death, until another child of the tmux server
  ends. `wrk` and the cockpit see that state and make tmux run one empty job, on whose end
  tmux collects the process (`listPanes` in `shared/src/tmux.ts`); the exit code is then
  there, and the time of death is the time of that collection.
