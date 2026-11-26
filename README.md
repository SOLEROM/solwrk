# solWrk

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

Needs Node 20 or newer (22 recommended), npm, and tmux 3.2 or newer. Claude roles need the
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
role ids, so do not run two workloads that both have a `mgr` unless one sets `name_prefix`
(see "Not verified yet").

## The workload file

```yaml
name: orchard                      # workload id
root: .                            # working directory of every role, relative to this file
name_prefix: ""                    # optional; prepended to every agent --name
defaults:
  kind: claude                     # claude | shell
  permission_mode: acceptEdits     # must be one class for the whole team
  tools: [Bash, Read, Write, Edit, Grep, Glob]
  model: null
board:                             # optional task ledger (append-only JSON Lines)
  file: ops/board/queue.jsonl
  fields: [id, title, objective, target, status, owner, priority, depends_on, acceptance, why, result, ts]
  status_enum: [open, claimed, blocked, done, dropped]
  front_field: target              # the field `wrk next <front>` filters on
  columns: [status, priority, target, objective, id, title]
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
wrk attach  [workload] role          attach this terminal to a role
wrk status  [workload]               the folded board, and each role: up / exited / missing
wrk task ID key=value …              append a row to the board ledger
wrk next [front]                     the top open, dependency-clear task
wrk fold                             the folded board as JSON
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

## The cockpit

```
./run.sh [--port N] [--public] [--skip-deps] [--rebuild] [--workload FILE]...
```

It listens on `127.0.0.1` only (port 6009, from `.port`) and prints a sign-in link. With
`--public` it listens on every network interface and prints one link per LAN address (see
"Security").

- **Tree (left).** Workloads and roles with a runtime dot (up, exited, not running) and an
  activity word. Click a role to open or focus its terminal. Right-click a role or a
  workload for panel actions, layouts, and start / restart / stop, each behind a
  confirmation. Workloads appear by themselves once started with `wrk up`.
- **Flow.** Under the roles of a workload, `flow` draws the team: who messages whom, who
  keeps the board, who uses which state folder. The links are read from the roles' prompts.
- **Workspace.** Drag tabs to split or stack; maximize from the role's right-click menu. Closing a
  panel only detaches. A role that is not running shows a placeholder with "Start role…".
- **Bottom bar.** Layout presets for the selected workload, and "Save layout" / "Load
  saved". The last layout is restored on reload.
- **Board and files.** Read-only: the folded ledger as a table, and the declared `state`
  folders with Markdown rendered inert (no scripts, images or working links).
- **Other terminals.** Any other session on the solWrk socket, and on sockets listed in the
  config file.
- **Left menu.** One list: Workloads (with the tree), Skills, Config and Help. The last
  three each cover the workspace; the terminals stay attached underneath. Drag the bar
  beside the menu to resize it; "Collapse" turns it into an icon strip.
- **Skills.** Guided jobs for one Claude agent, one folder per skill in `skills/`. Set a
  skill's parameters and spin it: one Claude session in tmux, opened as a panel. The
  shipped skill `new-workload` interviews you and writes a checked `workload.yaml`.
  See `help/guide/skills-view.md`.
- **Config.** Every YAML file that configures solWrk, in three layers: General
  (`config/solwrk.yaml`, in git), Local (`~/.config/solwrk/`) and one file per workload.
  Each file is edited as a form or as raw YAML; the text is checked before it is saved,
  and a settings change applies without a restart. "New workload" creates a workload
  (its own folder with a `workload.yaml`, from a starting point) in the folder you name,
  by default the `workloads_dir` setting, or lists an existing workload file.
- **Help.** The manual: the Markdown pages in `help/`, shown as a tree with the open page
  beside it. It covers the app's logic and every setting. Pages are read from disk each
  time, so editing one needs no build and no restart (rules in `help/reference/manual.md`).

The mouse wheel scrolls tmux history. Hold Shift to select text.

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

The sign-in link is printed to the terminal (and to the journal if you run the cockpit as
a service), and stays in the browser history; treat both like a password.

## Layout of this folder

```
shared/      workload spec, board engine, tmux access, wire types
runner/      the wrk CLI, the role prompt library (runner/roles), tmux.conf
backend/     auth, session registry, PTY broker, lifecycle gateway, file views
frontend/    tree, Dockview workspace, xterm.js terminals, board and file panels
workloads/   examples: demo, orchard, docs-km
tests/       unit and integration tests (real tmux on a throwaway socket)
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
config layers (what may be saved, what is refused, that the token is out of reach), and that stopping the backend leaves every role running. A fake `claude`
stands in for the real one, so no agent is started.

## Not verified yet

These need real Claude sessions on the target host and were not run:

- that `SendMessage` wakes an idle peer launched this way (the reference relies on it);
- whether two running workloads may both have an agent named `mgr` (if not, set
  `name_prefix` in one of them);
- behavior of Claude's full-screen UI in the cockpit beyond what tmux guarantees.

Differences from `plan1.md`:

- The activity word in the tree is **output-based** (`active` = the pane printed in the
  last few seconds), not from Claude hooks. Hook-based activity is not built.
- The tree is hand-written instead of React Arborist; the spec validator is hand-written
  instead of a schema library.
- A mainBench dock and a Terminator view (plan Stage 4) are not built.
- tmux 3.4 can fail to report a pane's exit code when the pane exits while other clients
  connect; the role still shows as exited, without the code.
