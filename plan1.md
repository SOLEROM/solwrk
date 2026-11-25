# solWrk — plan1: what to build and how

**Status:** proposal, 2026-11-25. Supersedes `plan0.md` wherever the two disagree; §10 lists
every change and the ones that need the operator's confirmation.

**Sources:** `ref0Gpt.md` (the cockpit concept), `plan0.md` (the two-layer idea and the
workload spec), `reference/demoRef1-ops/` (the working example being generalized), and the
architecture diagram proposed in chat (reviewed in §2).

**Built 2026-11-25** (Stages 1–2 and most of Stage 3). `README.md` describes what exists,
how to install and run it, and what differs from this plan.

---

## 1. What solWrk is

Two things, separable, in one repository:

1. **The runner** — a CLI, `wrk`, that reads one `workload.yaml` and starts a standing team
   of terminals in tmux: Claude Code agents and plain shells. It is the generalized form of
   `reference/demoRef1-ops/{plane.sh,roles/launch.sh,lib/board.sh}`. It works with no GUI.
2. **The cockpit** — a local web workbench (React + Dockview + xterm.js over a Node backend)
   that attaches to those tmux sessions: a tree of workloads and roles on the left, dockable
   live terminals in the middle, read-only views of the board and findings beside them.

The rule from `ref0Gpt.md` holds throughout: **the cockpit owns the views, tmux owns the
running terminals, the runner owns agent lifecycle, and the project owns its files.**
Opening, closing, moving or hiding a panel never starts or stops anything.

What must survive from the example, unchanged in behavior:

- Standing interactive `claude` sessions, one per role, watchable and typable.
- Native `SendMessage` as the only coordination channel, made reliable by a stable `--name`
  and one shared `--permission-mode` class.
- One ledger, one manager, workers pinned one per front.
- One knowledge writer (`scribe`), one read-only explainer (`ask`).
- All durable state in files, so stop and start resumes.

---

## 2. Review of the proposed architecture diagram

The diagram (React frontend with agent tree and Dockview of xterm.js panels → WebSocket →
Node backend with session registry, PTY broker and event collector → tmux server → existing
project state and scripts) is the `ref0Gpt.md` architecture, and **I agree with its
skeleton**: three backend parts, tmux as the persistent runtime, project files at the
bottom, and the event collector on a dotted (optional) path.

It is not enough to build from. Six changes:

| # | The diagram | Change | Why |
|---|---|---|---|
| 1 | The bottom box treats the launcher as an existing given (`ps/`) | Add the **runner + `workload.yaml`** as a first-class layer | The goal is a general system for future workloads. Without the runner the cockpit only serves the one hand-built team. |
| 2 | The backend has three boxes | Add a **lifecycle gateway** (allow-listed calls into `wrk`) and an **auth gate** in front of everything | The diagram has no path for start/stop/restart and no authentication. `ref0Gpt.md` §9 requires both. |
| 3 | tmux shows agents as peers but not how they are hosted | Fix it: **one tmux session per role, on a dedicated tmux socket** | The example uses one session with a window per role. Clients attached to one session share its current window, so every panel would show the same agent. |
| 4 | The tree lists agents only | Add **shell roles** and an **"other terminals"** group | The request is "multiple shells and agents"; `ref0Gpt.md` §1 also requires ordinary shells. |
| 5 | "Event collector — hooks / files" is one box | Split into a **file observer** (board, findings; read-only) and an **activity collector** (hooks; optional) | They have different trust, different stages and different failure modes. Files are needed; hooks may not exist on a host. |
| 6 | WebSocket arrow points down only | Two channels: a **terminal stream per panel** (both directions) and one **event stream** (server to client) | Keystrokes go up, output comes down; registry changes are a separate feed. |

The worker names in the diagram (`wrk-rc`, `wrk-fc`) are leftovers from an earlier example.
Fronts are whatever the workload file declares.

---

## 3. Architecture

```
┌──────────────────────────────────────────────────────────────────────────┐
│ FRONTEND — React + Vite (browser, loopback only)                          │
│  Session tree            Dockview workspace               Info panels      │
│  workloads → roles       xterm.js terminal per role       board, findings  │
│  + other terminals       splits, tabs, presets, pin       (read-only, S3)  │
└───────────┬──────────────────────┬───────────────────────────┬────────────┘
            │ REST + /ws/events    │ /ws/term (one per panel)  │ REST
┌───────────┴──────────────────────┴───────────────────────────┴────────────┐
│ BACKEND — Node + Fastify + ws                                              │
│  Auth gate: token cookie, Origin and Host checks, loopback bind            │
│  ┌────────────────┐ ┌────────────┐ ┌───────────────────┐ ┌──────────────┐  │
│  │ Session        │ │ PTY broker │ │ Lifecycle gateway │ │ Observers    │  │
│  │ registry       │ │ node-pty,  │ │ allow-listed      │ │ files (S3)   │  │
│  │ spec + tmux    │ │ one tmux   │ │ `wrk` verbs,      │ │ activity     │  │
│  │ reconciled     │ │ client per │ │ confirmed in UI   │ │ hooks (S3,   │  │
│  │                │ │ view       │ │                   │ │ optional)    │  │
│  └───────┬────────┘ └─────┬──────┘ └─────────┬─────────┘ └──────┬───────┘  │
└──────────┼────────────────┼──────────────────┼──────────────────┼──────────┘
           │ list-sessions  │ attach-session   │ execFile         │ read-only
┌──────────┴────────────────┴──────┐  ┌────────┴─────────────┐    │
│ tmux server on socket `solwrk`   │◀─│ RUNNER — `wrk` CLI   │    │
│ one session per role, tagged     │  │ reads workload.yaml  │    │
│ with workload and role           │  │ up, down, restart,   │    │
│  mgr │ wrk-<front> │ scribe │ ask│  │ attach, status, task │    │
│  shell roles                     │  │ role prompt library  │    │
└──────────┬───────────────────────┘  └────────┬─────────────┘    │
           │ claude --name <role> … SendMessage│ board engine     │
┌──────────┴───────────────────────────────────┴──────────────────┴─────────┐
│ PROJECT (owned by the project and its agents)                              │
│ workload.yaml · role prompts · board ledger (JSONL) · findings · diary/KM  │
└────────────────────────────────────────────────────────────────────────────┘
```

Ownership:

| State or operation | Authority |
|---|---|
| Start, stop, restart of a role | the runner (`wrk`); the cockpit only asks it, after confirmation |
| Running terminals | tmux |
| Agent-to-agent messages | native `SendMessage`; solWrk adds no channel |
| Board ledger | the workload's `mgr` |
| Knowledge writes | the workload's `scribe` |
| Layouts, presets, cockpit settings | the cockpit, in its own files |
| Connectivity and activity dots | the cockpit, rebuilt from tmux and hooks after every restart |

---

## 4. Runtime topology (the decision the rest depends on)

**One tmux session per role, all on a dedicated tmux socket named `solwrk`.**

- Session name: `<workload>__<role>` (for example `orchard__wrk-ingest`). The name is for
  humans. Identity is carried by tmux user options set at creation, `@solwrk_workload` and
  `@solwrk_role`, which the registry reads back with `list-sessions -F`. No code parses
  session names.
- Each session has one window with one pane running the role's command.
- `remain-on-exit` is on. When `claude` exits, the pane stays and tmux reports it dead; the
  registry shows the role as **exited**, and `wrk restart <role>` respawns the pane in
  place. No shell-keepalive trick is needed.
- Sizing policy: the cockpit allows one terminal panel per role (clicking a role that is
  already open focuses it). The sessions use tmux's `window-size latest`, so if the operator
  also attaches from a normal terminal with `wrk attach`, the most recently used client sets
  the size. The frontend debounces resize events.
- Sessions set `status off` (the panel title already names the role) and `mouse on` so the
  wheel scrolls tmux history. Selection and copy behavior under `mouse on` gets tuned in
  Stage 2.
- A dedicated socket keeps these sessions apart from the operator's own tmux, lets solWrk
  set these options without touching `~/.tmux.conf`, and gives the cockpit a small, known
  set of sessions to list.

**Process ownership risk.** If the backend runs as a systemd user unit and the first
`wrk up` is triggered from the cockpit, the tmux server starts inside the unit's cgroup and
dies when the unit stops (this host has seen exactly that with another app). The lifecycle
gateway therefore starts `wrk` detached from the unit (`systemd-run --user --scope` where
available), and "backend stop leaves agents running" is an acceptance test for both start
paths.

**Agent names.** `--name` is the role id (`mgr`, `wrk-ingest`), as today. Whether two
workloads running at once can both have a `mgr` is not known; it depends on how
`SendMessage` scopes names on a host. Stage 0 tests it. If names are host-wide, the spec's
`name_prefix` becomes mandatory when a second workload is up, and role prompts use the
`{{name}}` variables below instead of bare names.

---

## 5. The runner

### 5.1 `workload.yaml`

```yaml
name: orchard                      # workload id; prefix of tmux session names
root: .                            # cwd for every role, relative to this file
name_prefix: ""                    # optional; prepended to every agent --name
defaults:
  kind: claude                     # claude | shell
  permission_mode: acceptEdits     # one class for the whole team, or SendMessage stops waking peers
  tools: [Bash, Read, Write, Edit, Grep, Glob]
  model: null
board:
  file: ops/board/queue.jsonl
  fields: [id, title, objective, target, status, owner, priority,
           depends_on, acceptance, why, result, ts]
  status_enum: [open, claimed, blocked, done, dropped]
  front_field: target              # which field `wrk next <front>` filters on
  columns: [status, priority, target, objective, id, title]
state:                             # read-only roots the cockpit may show
  findings: ops/findings
  reports: ops/reports
  diary: diary
roles:
  - id: mgr
    prompt: builtin:mgr            # from the role library, or a path to your own file
    boot: builtin:mgr              # opening turn; a path or inline text also works
    pin: true
  - id: scribe
    prompt: builtin:scribe
  - id: ask
    prompt: builtin:ask
    tools: [Bash, Read, Grep, Glob]          # read-only: no Write, no Edit
  - id: wrk
    prompt: builtin:worker
    fronts: [gateway, ingest, scheduler, storage]   # expands to wrk-gateway, wrk-ingest, …
    default_up: [gateway, ingest]
  - id: logs
    kind: shell
    command: "tail -F var/log/app.log"       # omit command for a plain login shell
presets:
  - { name: "Manager focus", layout: mgr-wide }
  - { name: "Worker grid", layout: grid }
```

Prompts and boot turns are templates. Variables: `{{workload}}`, `{{role}}`, `{{name}}`,
`{{front}}`, `{{fronts}}`, `{{mgr}}`, `{{scribe}}`, `{{board_file}}`, and each `state` key.
This replaces the hard-coded paths, front lists and `$NAME` interpolation in the example's
`launch.sh` and `roles/*.md`. The role library ships generalized copies of the four example
prompts; a workload overrides any of them with its own file.

The spec is validated with a schema (unknown keys and bad enums fail with a message naming
the line), and the same schema module is used by the backend.

### 5.2 `wrk` commands

```
wrk ls                               list workload files found under the current project
wrk up      [workload] [roles…]      start missing roles (default set if none named)
wrk down    [workload] [roles…]      stop named roles, or the whole workload
wrk restart [workload] role          respawn one role in place
wrk attach  [workload] role          plain tmux attach from a normal terminal
wrk status  [workload]               folded board + each role: up / exited / missing
wrk task ID k=v …                    append a ledger row
wrk next [front] | wrk fold          board queries
wrk launch  workload role            internal: the command each tmux pane runs
```

Differences from `plane.sh`: `up` is additive (it starts what is missing instead of exiting
when anything is up), single roles can be stopped and restarted, and there is no `seed`
(example workloads carry their own sample ledger).

`wrk launch` emits the same three load-bearing flags as today, from the spec:
`--name <name> --permission-mode <class> --allowedTools <list>`, plus
`--append-system-prompt <rendered prompt>` and the rendered boot turn. Shell roles run their
`command` or the login shell. The pane environment gets `WRK_WORKLOAD`, `WRK_ROLE`,
`WRK_FRONT`, and `wrk` on `PATH`, so agents run `wrk status` and `wrk task …` instead of
sourcing a library by path.

### 5.3 Board engine

The semantics are the example's, exactly: append-only JSONL, every write a full line under a
lock, fold by `id` with a deep merge where later rows win, malformed rows skipped.
`next` returns the top-priority `open` row whose dependencies are all `done`, optionally for
one front.

It is implemented once, in TypeScript, in the shared package, and used by both `wrk` and the
cockpit's board panel, so the two can never fold differently. `task` warns on a field outside
`board.fields` and rejects a `status` outside `status_enum`. The deprecated `msg`, `inbox`
and `inbox_wait` helpers are not carried over. The test suite replays ledgers through the
reference `board.sh` and the new engine and requires identical folds.

### 5.4 Implementation language

`wrk` is a TypeScript CLI in this repository, sharing the spec schema and board engine with
the backend. The price is that the headless path needs Node; the gain is one parser, one
fold and one test suite instead of a bash/jq copy and a TypeScript copy.

---

## 6. The cockpit backend

Node, Fastify, `ws`, `node-pty`. Binds `127.0.0.1` on the port in `.port` (6009).

**Auth gate.** On first start the backend creates a random token in
`~/.config/solwrk/token` (mode 0600) and prints a one-time URL carrying it. The browser
exchanges it for an HttpOnly, SameSite=Strict session cookie. Every REST call and WebSocket
upgrade requires the cookie, an `Origin` on the allow-list, and a `Host` of
`127.0.0.1` or `localhost` (this stops DNS rebinding). There is no public bind in v1; remote
use is an SSH tunnel.

**Cockpit config.** `~/.config/solwrk/config.yaml` lists project roots (or workload files)
the cockpit serves, and optionally extra tmux sockets to show under "other terminals".
Workloads from different projects never share a tree node or a file root.

**Session registry.** Loads the configured workload specs (expected roles) and polls
`tmux -L solwrk list-sessions` about every two seconds (what is really there), reconciles
them, and pushes changes on `/ws/events`. Per role it reports three independent facts:

| Fact | Values | Source |
|---|---|---|
| Runtime | up, exited, missing | tmux session and pane state |
| Transport | attached, detached, error | the broker |
| Activity | working, idle, attention, unknown | hooks, if present (Stage 3) |

Missing roles are placeholders. Sessions on the socket with no matching spec, and sessions
on configured extra sockets, appear under "other terminals". tmux Control Mode can replace
polling later if polling proves too slow.

**PTY broker.** One `/ws/term` connection per terminal panel. On open, the broker checks
the requested workload and role against the registry, then spawns
`tmux -L solwrk attach-session -t =<session>` in a node-pty with an argument array (never a
shell string). Output goes to the socket as binary frames; input and resize come back as
frames of their own type. On socket close the broker kills its tmux client, which is a
detach; the session is untouched. Reconnecting is a fresh attach and tmux redraws the live
screen, so nothing is buffered for replay and no input can be duplicated. Backpressure: when
the socket's send buffer passes a high-water mark the pty is paused, and resumed below a
low-water mark, so a noisy agent cannot grow backend memory.

**Lifecycle gateway.** `POST /api/lifecycle` accepts a verb from a fixed list
(`up`, `down`, `restart`), a workload id that must be loaded, and role ids that must exist
in that spec. It runs `wrk` with `execFile` and those validated arguments. Nothing from the
client reaches a shell.

**Observers (Stage 3).**
- Files: Chokidar watches the spec's `board.file` and `state` roots. Reads are confined to
  those roots after resolving symlinks. The backend has no write route for them.
- Activity: when enabled per workload, `wrk launch` passes Claude a generated settings file
  whose hooks append one small line per event to
  `~/.local/state/solwrk/activity/<workload>/<role>.jsonl`. The cockpit tails those files.
  The hooks never block, never read prompts or tool payloads, and are not involved in
  `SendMessage`. Which hook events fire when a peer message wakes an idle agent is unknown
  until tested (Stage 0); without usable hooks activity stays "unknown".

**API shape.** `GET /api/workloads`, `GET /api/workloads/:id`, `GET|PUT /api/layouts/:id`,
`POST /api/lifecycle`, later `GET /api/workloads/:id/board` and `…/files`. Responses use one
envelope: `{ ok, data, error }`. Terminal contents are never logged.

---

## 7. The cockpit frontend

React, TypeScript, Vite, Dockview, React Arborist, xterm.js with the fit addon, Zustand.

- **Tree.** Workloads → roles (fronts expanded) → "other terminals". Each row shows the
  runtime dot and, separately, the activity mark, plus whether its panel is open, hidden or
  focused. Click focuses or opens; the context menu has open, hide, maximize, and the
  lifecycle verbs behind a confirmation dialog.
- **Workspace.** Dockview provides splits, tabs, drag-and-drop docking, maximize and layout
  serialization. Panel ids are logical (`term:<workload>/<role>`), so saved layouts restore
  by identity. Hiding or closing a panel closes its terminal stream (a detach); reopening
  attaches again.
- **Terminals.** The xterm.js instance lives outside React's render cycle so that moving a
  panel between groups does not recreate it. Input goes only to the focused terminal; there
  is no broadcast.
- **Presets and pinning.** Built-in presets (Manager focus, Worker grid, All) are generated
  from the spec; user layouts are saved per workload in
  `~/.local/state/solwrk/layouts/<workload>.json`. Pinning is application logic: when a
  preset is applied, roles marked `pin: true` are kept in place. No paid Dockview feature is
  used.
- **Info panels (Stage 3).** Board table from the shared fold, and findings, reports and
  diary as sanitized Markdown with links inert. Read-only.
- **Look.** A compact dark engineering workbench, as sketched in `ref0Gpt.md` §3.

---

## 8. Repository layout

```
solwrk/
  shared/      spec schema, board engine, wire protocol types
  runner/      the `wrk` CLI and the role prompt library
  backend/     auth, registry, broker, lifecycle gateway, observers
  frontend/    tree, workspace, terminal, panels
  workloads/   examples: orchard.yaml (the demo team), docs-km.yaml
  tests/       unit, integration (real tmux on a throwaway socket), end-to-end
  deploy/      optional systemd user unit and installer
  run.sh       the single start entry point (install, build, serve on loopback)
  reference/   the vendored example (frozen)
```

One npm workspace, versions pinned, a single lockfile. Everything needed to build lives in
this folder, so it can be moved to another host. On a solBench host it can additionally get
a `.port` roster row, a unit, and a mainBench dock; none of that is required.

---

## 9. Stages and acceptance

**Stage 0 — checks and scaffold.** Before writing features, establish on the target host:

| Check | Decides |
|---|---|
| `SendMessage` wakes an idle peer launched by `--name` with a shared permission mode | whether the whole coordination model holds |
| Two sessions with the same `--name` in different project roots | whether `name_prefix` is mandatory |
| Which hooks fire on a prompt, a tool call, a stop, and a peer-message wake | whether activity can be more than "unknown" |
| Dockview free core: serialize and restore, hide and reopen, keeping a panel's DOM alive across moves | whether Dockview stays or FlexLayout replaces it |
| tmux on this host: user options in `list-sessions -F`, `remain-on-exit` + respawn, `window-size latest` with two clients | whether §4 works as written |
| Licenses, maintenance and current versions of every dependency in `ref0Gpt.md` §4; node-pty builds | the pinned lockfile |

Then scaffold the workspace, `run.sh`, lint, and test harness.
*Accept:* every check has a written result; an empty page is served on loopback.

**Stage 1 — the runner.** Spec schema, `wrk` commands, board engine, role library, the two
example workloads.
*Accept:* `wrk up` on `orchard.yaml` starts the same team as the reference (same names, same
three flags, same boot behavior), one tmux session per role; `mgr` dispatches to a worker by
`SendMessage` and gets the reply; `wrk restart` replaces one role without touching the
others; `wrk down` then `wrk up` resumes from the ledger; `docs-km.yaml` runs with no code
change; a shell role runs beside the agents; board folds match the reference engine.

**Stage 2 — cockpit MVP.** Auth gate, registry, broker, tree, Dockview workspace, saved
layouts.
*Accept:* all running roles and externally created sessions are discovered, none spawned;
clicking a role opens or focuses its terminal while others stay; several terminals run side
by side and can be split, tabbed, hidden, restored and maximized; Claude prompts and
full-screen programs render and take input; closing panels, switching layouts, closing the
browser and restarting the backend all leave every agent running under the same name;
layouts restore by role; missing roles are placeholders; a request without the cookie, with
a foreign `Origin`, or with a foreign `Host` is refused; a flood of output keeps backend
memory bounded; an external `wrk attach` resizes predictably; the listener is loopback only.

**Stage 3 — agent-aware.** Lifecycle controls, presets and pinning, activity marks, board
and file panels.
*Accept:* lifecycle requests with an unknown verb, workload or role are refused; agents
started from the cockpit survive a backend stop; activity shows "unknown" with hooks off;
file panels cannot reach outside the configured roots (symlinks included) and have no write
path; Markdown renders inert; `SendMessage` behaves the same with hooks on.

**Stage 4 — optional.** systemd user unit, mainBench dock and theme parity, a Terminator
view (each Terminator pane runs `wrk attach <role>`, reusing the reference layout
generator), tmux Control Mode discovery, Electron wrapper, notifications.

**v1 = Stages 0–2**, as locked in `plan0.md`.

---

## 10. Changes from plan0

Carried over unchanged: the two-layer split, the clean-room stack, port 6009, v1 scope, the
docs/KM second workload, the ownership table, and every "must preserve" property.

Changed, and why:

| # | plan0 | plan1 | Reason |
|---|---|---|---|
| 1 | One tmux session per workload, a window per role | One session per role on a dedicated socket | Shared sessions show the same window in every panel. |
| 2 | Runner lives in a `solBench/workloads/` kit | Runner lives in this repository (`runner/`, `shared/`) | The folder must build on a host with no solBench. A solBench shim can be added later. |
| 3 | `board.sh` kept verbatim | Same semantics, reimplemented once in TypeScript | The script hard-codes the example's paths, variable name and columns, and the cockpit needs the same fold. |
| 4 | `plane.sh`-style bash runner | TypeScript `wrk` CLI | One spec parser shared with the backend. |
| 5 | Auth as a Stage 3 test line; `--public` allowed | Token auth in the MVP; no public bind in v1 | A terminal endpoint is shell access. |
| 6 | Whole-workload `up` and `down` | Additive `up`, per-role `down` and `restart` | Needed to relaunch one dead agent or add a front. |
| 7 | All roles are Claude sessions | `kind: shell` roles and an "other terminals" group | Shells are part of the request. |
| 8 | `wrk gui` starts agents inside Terminator | Terminator becomes an optional view over tmux (Stage 4) | Agents started outside tmux are invisible to the cockpit. |
| 9 | `wrk status` reports SendMessage reachability | Reports tmux runtime state only | Reachability is only visible from inside a Claude session. |
| 10 | Prompts and boot turns partly hard-coded | Templates with declared variables, plus a role library | Removes the example's paths and front names from code. |

**Needs the operator's confirmation before Stage 1:** rows 1, 2, 3 and 4 reverse or reshape
decisions recorded as locked in `plan0.md`. Row 1 is forced by how tmux works; rows 2–4 are
recommendations with the trade-offs stated above.

**Still unknown until Stage 0 runs:** the `SendMessage` wake on the target host, name
scoping across workloads, hook coverage, and Dockview's free-core behavior.
