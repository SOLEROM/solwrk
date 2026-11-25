# solWrk — a general workload cockpit (plan0)

**What this plans.** Turn the one‑off `demoRef1/ops` agent workload into a *general*
platform: a reusable way to **define** a workload (a team of roles, fronts, a board
and shared state) and **run** it as many standing shells/agents, plus a dockable
cockpit to watch and drive them. It takes the `ref0Gpt.md` concept (tmux + Dockview
observability layer) as the UI north star and builds the cockpit as a **clean‑room
React/Fastify/node‑pty app** exactly as that concept proposes, while the *workload engine*
underneath lives as a shared **solBench kit** so the runtime is reusable across projects.

> **Decisions locked (2026‑11‑25).** Stack = **clean‑room per ref0Gpt** (React + Vite +
> Fastify + node‑pty + ws), *not* bench‑native webterm. v1 scope = **through the cockpit
> MVP** (Layer A + the Dockview workbench, ref0Gpt Stage 1). Layer A = a
> **`solBench/workloads/` kit**. Second workload to prove generality = a **docs/KM team**.
> §3 and §8 below are updated to match; the bench‑native option is kept only as a recorded
> road‑not‑taken.
>
> **Self‑contained & portable.** This folder carries everything an implementer needs. The
> worked example it generalizes is vendored at **`reference/demoRef1-ops/`** (see
> `reference/README.md`); the cockpit concept is **`ref0Gpt.md`**, beside this file. No
> path outside `solwrk/` is required to read or build from this plan — the folder is meant
> to be moved to another host and implemented there. The only laptop‑specific section is
> **D6 (bench citizenship)**, which applies only if the target host runs the solBench
> family; on any other host, ignore D6 and treat solWrk as a standalone app.

Two readers, one promise: an operator who wants to *click into* a running team, and a
project author who wants to *declare* a new team in a YAML file and get all of the
above for free.

---

## 1. What exists today, and what we generalize

The worked example — vendored at **`reference/demoRef1-ops/`** so this plan needs nothing
outside `solwrk/` — is a hand‑built, project‑specific driver:

| Piece | What it does | Why it's special‑cased to demoRef1 |
|---|---|---|
| `plane.sh up/down/attach/status` | opens a tmux session `demoRef1`, one pane per role | session name, role set, fronts all hard‑coded |
| `roles/launch.sh ROLE [TARGET]` | the per‑pane command: stable `--name`, shared `--permission-mode acceptEdits`, `--allowedTools`, role prompt, boot turn | role list `mgr\|ask\|scribe\|worker` baked in |
| `roles/*.md` | the role system prompts | demoRef1's demo-domain wording |
| `lib/board.sh` | append‑only `queue.jsonl` task ledger + fold (last‑row‑per‑id wins) | schema is demoRef1's fields |
| `runTerminator.sh` + `mk_terminator_layout.py` | a GUI front‑end: one Terminator window, native pane per agent | throwaway layout, Terminator‑only |
| `findings/`, `reports/`, `diary/`+`km/` | durable state; `scribe` is sole knowledge writer | project data |

The working *ideas* here are already excellent and must be preserved exactly:

- **Standing interactive sessions, one per pane** — watchable, typable, warm context.
- **Native `SendMessage` is the coordination channel** — stable `--name` + one
  `--permission-mode` *class* makes a dispatch wake an idle peer: no polling, no idle
  token burn, no file‑IPC. The board files are the *durable truth*; messaging is the
  fast path.
- **One ledger, one manager, workers pinned to one front** — cures the old thrash of a
  single session hopping across fronts and losing the thread.
- **Scribe is the sole knowledge writer; `ask` is read‑only** — notes never double‑written.
- **Everything restart‑survives from files** — close the window, `up` again, `mgr`
  re‑reads the ledger.

What is *not* general yet: the roles, fronts, board schema, launch flags, session
name, and GUI are all welded to demoRef1. **Generalizing means lifting those into a
declarative spec + a reusable runner, and giving the operator a real cockpit.**

---

## 2. The shape of the solution — two layers

The cleanest split (and the one `ref0Gpt.md §1` argues for) is: *the workbench owns the
views, tmux owns the runtime, the project owns the agents*. We make that literal with
**two independently useful layers**:

```
┌─────────────────────────────────────────────────────────────────────┐
│  LAYER B — solWrk cockpit (the app, optional)                        │
│  Dockview docking · xterm.js terminals over node‑pty · session tree  │
│  read-only board/findings/diary panels · layout presets · lifecycle  │
│         ▲ attaches to, never owns, the tmux sessions below           │
├─────────────────────────────────────────────────────────────────────┤
│  LAYER A — the workloads kit (CLI, no GUI required)                   │
│  workload.yaml  ·  wrk up/down/status/attach  ·  generalized         │
│  launch.sh + board.sh  ·  role library  ·  tmux session per workload  │
│         ▲ this is demoRef1/ops, lifted into solBench and parameterized   │
├─────────────────────────────────────────────────────────────────────┤
│  tmux  →  standing `claude --name <role>` sessions  →  SendMessage    │
│  durable state: board/queue.jsonl · findings/ · project diary/km      │
└─────────────────────────────────────────────────────────────────────┘
```

**Layer A alone** already honors "I don't *must* have a web option": you get a reusable
`wrk up` that any project drops in and configures with one YAML file — a strict superset
of today's `plane.sh`, runnable headless, on tmux (or Terminator) with no browser.

**Layer B** is the `ref0Gpt.md` workbench: a dockable, agent‑aware cockpit that *attaches*
to whatever Layer A (or an external launcher) has running. It never spawns agents just
because a panel opened.

This is the single most important decision in the plan: **keep the runtime (A) and the
presentation (B) separable.** It lets us ship value early (A is a week of work), keeps the
GUI from ever being load‑bearing for the agents, and matches the ownership table below.

---

## 3. Key design decisions

### D1 — Stack: clean‑room React/Fastify/node‑pty, per ref0Gpt §4  ✅ locked

The cockpit is built exactly as `ref0Gpt.md §4` specifies: **React + TypeScript + Vite**
front end, **Fastify + ws** backend, **node‑pty** hosting a tmux client per attached view,
**Dockview** for docking, **React Arborist** for the session tree, **xterm.js** (+ fit
addon) for terminals, **Zustand** for UI state, **Chokidar** for optional read‑only file
watches. Pin versions; verify free‑edition features, maintenance status and licenses before
coding (ref0Gpt §4).

This is a deliberate, recorded deviation from the bench's usual Flask + webterm stack. The
trade, and why it was chosen anyway:

| Consequence of clean‑room | Mitigation / why accepted |
|---|---|
| A second terminal transport (node‑pty/ws) alongside the bench's webterm | Accepted: ref0Gpt's broker semantics (clean detach, reconnect‑to‑live‑screen, bounded buffering/backpressure) are specified against node‑pty; we follow them verbatim rather than retrofit webterm. |
| New front‑end toolchain (Vite/React/TS) not shared with the Flask apps | Isolated under `solwrk/{frontend,backend}`; it touches no other app. |
| No automatic `mainBench` iframe, `4ColThems`, or `vsCodeFront` reuse | The Vite build still serves on a loopback bench port and *can* be docked in mainBench as an iframe and themed to the four palettes — treated as **Stage‑3 polish**, not a blocker. |

**Road not taken (bench‑native).** A Flask app reusing `webterm` (already
xterm.js‑over‑tmux‑in‑a‑pty — ref0Gpt's exact "MVP PTY broker"), `vsCodeFront` chrome,
`4ColThems`, `ipcapps`, docked in `mainBench`, with Dockview the only new dependency.
Lighter and more integrated; **not chosen**. Recorded here in case the clean‑room build
proves heavier than its worth and we want to pivot.

### D2 — The workload is a declarative spec, not code
A workload is fully described by one `workload.yaml` (schema in §4). The runner reads it;
no per‑project shell edits. demoRef1 becomes *a* workload file, not *the* code.

### D3 — The generalized board schema is author‑defined, with a sane default
`board.sh`'s ledger (append‑only JSONL, fold last‑row‑per‑id‑wins, tolerant of malformed
rows) is kept verbatim as the engine; the *field set* moves into the spec. Default
fields = today's (`id title objective target status owner priority depends_on acceptance
why result ts`). A workload may add/rename fields. **No second ledger, ever** (ref0Gpt §2).

### D4 — The cockpit is strictly an observer + input router
Opening/closing/moving/hiding a panel never starts, restarts or terminates an agent
(ref0Gpt §6). Lifecycle (`up`/`down`/restart a role) is a separate, confirmed action that
calls Layer A's scripts — the only authority for agent lifecycle.

### D5 — One dockable agent per tmux *session* for the MVP; don't reinvent pane isolation
Prefer **one dockable agent per tmux *session*** for the MVP (ref0Gpt §5 "PTY broker").
Our runner already makes one window/pane per role in a session; the cockpit attaches a
**node‑pty tmux client per role** (ref0Gpt's broker) and streams it to xterm.js over ws.
Control‑Mode / per‑pane isolation is a later optimization, not v1.

### D6 — Bench citizenship (lightweight, since the app is clean‑room)
New app `solwrk/` (this folder): a free `.port` (**6009**, the gap between soldo 6008 and
interpreta 6010). Because the backend is **Fastify/Node**, not Flask, it does *not* use
`run.sh`'s `webterm_ok`/venv machinery — instead a `run.sh` that `npm ci` + builds the
Vite front end and starts the Fastify server on `.port`, plus `deploy/systemd/install.sh` +
template (adapted from paster's) so it runs as unit `solwrk`. It still obeys the root rules:
finds anything shared as the sibling `../solBench`, never sets `SOLBENCH_HOME`, carries no
host‑path literal (`tests/test_no_host_paths.py`), binds loopback by default. Roster rows go
in `solBench/myApps.md`, `solBench/readme.md`, `bench.toml`, `~/.solgit/registry.yaml`;
`myApps.md` notes it as the one Node/Fastify app so the "every app is Flask" shape stays
honest.

---

## 4. Layer A — the `workloads` kit and the `workload.yaml` spec

**Where it lives:** a new self‑contained kit `solBench/workloads/` (like `webterm`,
`ipcapps`) with its own `install.sh`, tests, readme. A project adopts it by placing a
`workload.yaml` (or several under `workloads/`) and getting the `wrk` CLI. This is the
generalization of `demoRef1/ops/{plane.sh,roles,lib}`.

### 4.1 The spec (example: today's demoRef1, now declarative)

```yaml
# <project>/workloads/demoRef1.yaml
name: demoRef1                       # tmux session name + cockpit workload id
root: .                           # project root the agents run in (cwd for every pane)
defaults:                         # applied to every role unless overridden
  permission_mode: acceptEdits    # the shared *class* that makes SendMessage auto-wake
  tools: [Bash, Read, Write, Edit, Grep, Glob]
  model: null                     # inherit; or pin per workload/role
board:
  file: ops/board/queue.jsonl     # append-only ledger; engine = today's board.sh
  fields: [id, title, objective, target, status, owner, priority,
           depends_on, acceptance, why, result, ts]
  status_enum: [open, claimed, blocked, done, dropped]
state:                            # read-only panels the cockpit may render (Layer B)
  findings: ops/findings
  reports:  ops/reports
  diary:    diary
roles:
  - id: mgr                       # stable --name
    prompt: roles/mgr.md          # --append-system-prompt source
    boot: roles/boot/mgr.txt      # the one-line opening turn (optional)
    pin: true                     # cockpit: keep visible across layout switches
  - id: scribe
    prompt: roles/scribe.md
    writes: [diary, km, ops/reports]   # documents the sole-writer contract
  - id: ask
    prompt: roles/ask.md
    tools: [Bash, Read, Grep, Glob]    # read-only override: no Write/Edit
  - id: wrk
    prompt: roles/worker.md
    fronts: [gateway, ingest, scheduler, storage]   # fans out to wrk-gateway, wrk-ingest, ...
    pinned_front: true            # one worker per front; context stays warm
    default_up: [gateway, ingest] # which fronts `wrk up` starts by default
presets:                          # cockpit layout presets (Layer B); names only in A
  - { name: "Manager focus", layout: mgr-wide }
  - { name: "Worker grid",   layout: grid }
```

The spec captures **exactly** what is hard‑coded today: role set, stable names, the
read‑only tool override for `ask`, the per‑front worker fan‑out, the shared permission
class, the board schema and the state folders. Nothing demoRef1‑specific remains in code.

### 4.2 The runner — `wrk` (generalized `plane.sh` + `launch.sh`)

```
wrk up [workload] [roles/fronts...]   # tmux session per workload, a pane per role
wrk down [workload]                   # kill session; board + state persist
wrk attach [workload]                 # tmux attach
wrk status [workload]                 # folded board + live panes + SendMessage reachability
wrk gui   [workload]                  # optional: open Terminator layout (today's path)
wrk ls                                # discover workload.yaml files under the project
```

- `launch.sh` becomes spec‑driven: name/tools/prompt/boot all read from the role entry;
  the three load‑bearing flags (`--name`, `--permission-mode <class>`, `--allowedTools`)
  are emitted per role exactly as today.
- `board.sh` is copied in **unchanged** as the ledger engine; only the field list is
  parameterized. `status`/`next`/`fold`/`task` keep working.
- Terminator layout generation stays available (`wrk gui`) for the no‑browser path,
  driven by the same spec — so nothing regresses for someone who liked the GUI panes.

**Acceptance for Layer A:** `cp` demoRef1's four role prompts beside a `demoRef1.yaml`, run
`wrk up`, and get byte‑for‑byte the team you have today — but now a *second* workload
(say a docs‑refactor team, or a bench‑wide chore team) is just another YAML file.

---

## 5. Layer B — the solWrk cockpit (ref0Gpt, clean‑room)

A **Fastify/Node** backend (unit `solwrk`, port 6009) serving a **Vite/React** Dockview +
xterm.js front end. Its four internal parts map one‑to‑one onto `ref0Gpt.md §5`:

### 5.1 Session registry (ref0Gpt §5 "Session registry")
Maps **logical role identity** (`mgr`, `wrk-ingest`) ⇄ tmux session/window/pane ⇄
connectivity ⇄ optional activity. Built from two sources, reconciled:
1. the `workload.yaml` (expected roles, pins, presets, aliases), and
2. live `tmux list-sessions/-windows/-panes` (what's actually up).
Discovers sessions created outside the cockpit; shows missing roles as **disconnected
placeholders**, never auto‑spawns (ref0Gpt §3/§10). Transient tmux ids kept separate from
stable aliases, so saved layouts restore by *identity*.

### 5.2 PTY broker — node‑pty (ref0Gpt §5 "PTY broker and tmux integration")
Each terminal panel is a **node‑pty** pseudo‑terminal running a tmux client attached to the
role's session, streamed to xterm.js over ws (ref0Gpt's MVP broker). Detach ≠ kill;
reconnect renders the live screen, never replays input or restarts Claude. **Bounded
buffering / backpressure** and a **single‑active‑view sizing policy** per role (ref0Gpt §5),
verified against external SSH/tmux clients in the acceptance tests.

### 5.3 Docking shell (ref0Gpt §3 "Dockable workspace")
A React shell styled as a compact dark engineering IDE; **Dockview** provides nested
splits, drag‑and‑drop docking, tab groups, maximize/restore, hide/reopen, and **layout
serialization**. A persistent, collapsible **session tree** (left, React Arborist) lists
workloads → roles → fronts, showing selected / visible / hidden / disconnected / attention
states, with
**activity separate from connectivity** (ref0Gpt §3). Manager is **pinned** (app‑level, no
commercial Dockview features) in the default layout. Presets: Manager Focus, Worker Grid,
All Agents, Knowledge + user‑defined, saved by logical identity (ref0Gpt §3).

### 5.4 Read‑only project panels (ref0Gpt §3 "Project information panels", added last)
Dockable, **read‑only** renderers for the board ledger, `findings/`, `reports/`, `diary`.
Render the existing files (no parallel truth); tolerate partial JSONL / file replacement /
parse errors; treat all file content (Markdown, links) as **untrusted data**. Live refresh
via **Chokidar** (the backend already runs Node). **Panels cannot write agent‑owned
files** (ref0Gpt §10).

### 5.5 Activity (optional, degrades to "unknown")
Claude lifecycle hooks (if present on this install) emit lightweight local status →
mapped to stable identities → working / idle / attention / offline / unknown. Never
block tools, inject prompts, or become a dependency of `SendMessage`. If hooks are absent,
show "unknown" and keep fully functional terminals (ref0Gpt §5).

### 5.6 Bench wiring (optional; only on a solBench host — see D6)
On a host that runs the solBench family, solWrk can still be a good citizen even as a
Node app: dock in **mainBench** as a loopback iframe, and optionally theme to the four
palettes. These are **Stage‑3 polish**, not MVP, and are skipped entirely on any other
host. On a standalone host, solWrk is just its own Vite build on `.port`.

---

## 6. State ownership & safety (ref0Gpt §6/§9 + bench CLAUDE.md)

| State / operation | Authority |
|---|---|
| Agent create / restart / terminate | **Layer A `wrk` scripts only** (confirmed in GUI) |
| Running shell / terminal session | **tmux** |
| Agent‑to‑agent messaging | **native Claude `SendMessage`** (cockpit adds no channel) |
| Task ledger | the workload's `mgr` |
| Diary/KM writes | the workload's `scribe` |
| Panel arrangement, presets, aliases | **solWrk** (its own storage) |
| Connectivity / activity indicators | **solWrk**, derived from tmux + optional hooks |

Security (bench + ref0Gpt §9): **loopback bind by default** (like every bench app;
`--public` only behind the existing trusted‑LAN posture), validate WS origins,
**never build shell commands from client‑supplied session names/paths** (allow‑list the
`wrk` verbs + known workload ids), constrain file viewers to the spec's configured roots
with symlink‑traversal checks, sanitize rendered Markdown, don't log terminal contents or
secrets. The cockpit **inherits, never strengthens or weakens** agent permissions. No
Claude credentials in any config. Honors root CLAUDE.md: stop units with
`systemctl --user stop`, never commit on our own, `/proj` paths only.

---

## 7. Delivery stages & acceptance tests

**Stage 0 — scaffold the app** (`solwrk/{frontend,backend}`): Node/Fastify server + Vite
React app, `.port=6009`, `run.sh` (`npm ci` + build + serve, loopback), `test_no_host_paths`
equivalent, systemd template. On a solBench host also register in the roster (D6); elsewhere
skip that.
*Accept:* the server serves a loopback page on 6009; no host‑path literal in the tree.

**Stage 1 — Layer A kit** (`solBench/workloads/` + `wrk` CLI): spec parser, generalized
`launch.sh`/`board.sh` (both lifted from `reference/demoRef1-ops/`), Terminator path. Port the
vendored demoRef1 example to a `demoRef1.yaml`.
*Accept:* `wrk up` reproduces the `reference/demoRef1-ops/` team exactly (same names, flags,
board, boot turns); the **docs/KM** workload (§8) runs from a second YAML with zero code
changes; `wrk down` leaves the board intact; `wrk up` resumes from it.

**Stage 2 — cockpit MVP** (ref0Gpt Stage 1): Dockview shell + React Arborist session tree +
node‑pty/xterm.js terminal panels + registry + tmux discovery.
*Accept (from ref0Gpt §10):* discover externally‑created sessions and all configured roles
without spawning duplicates; clicking the tree focuses/opens a terminal while others stay
visible; multiple independent sessions dock/split/tab/hide/restore/maximize; interactive
Claude prompts and alternate‑screen apps render and take keyboard input; closing panels /
changing layouts / disconnecting the browser / restarting the backend **preserves agent
processes and identities**; saved layouts restore and reconnect; missing sessions show as
placeholders, never auto‑launch.

**Stage 3 — agent‑aware + panels + polish** (ref0Gpt Stages 2–3): manager pinning, presets,
connectivity + optional activity hooks, confirmed lifecycle controls wired to Layer A,
read‑only board/findings/diary panels; on a solBench host, optional mainBench dock + theme
parity (D6/§5.6).
*Accept:* native `SendMessage` still wakes an idle peer in the installed Claude (verified,
not assumed); activity degrades to "unknown" without hooks; panels cannot modify
agent‑owned files; auth/origin/loopback/restricted‑lifecycle checks pass.

**v1 = Stages 0–2** (locked, §8). Layer A (Stage 1) is independently useful and GUI‑optional;
Stage 3 is polish on top of a working cockpit.

---

## 8. Decisions — settled (2026‑11‑25)

| # | Decision | Chosen |
|---|---|---|
| 1 | Stack (D1) | **Clean‑room React + Vite + Fastify + node‑pty + ws** per ref0Gpt §4. Bench‑native kept only as a road‑not‑taken. |
| 2 | Where Layer A lives | **A shared `solBench/workloads/` kit** (vendored‑per‑project rejected). |
| 3 | Port | **6009** (laptop/solBench only; irrelevant on a standalone host). |
| 4 | v1 scope | **Through the cockpit MVP** — Layer A **and** the Dockview workbench (Stages 1–2). |
| 5 | Second workload | **A docs/KM team** — mgr + scribe + workers over a repo's docs/knowledge. |

Nothing is blocking; implementation can start at Stage 0. One thing to **verify early on
the target host** (not decide): that native `SendMessage` wakes an idle peer in that
host's installed Claude — the whole coordination model rests on it (ref0Gpt §10). If that
host's Claude lacks it, fall back to the board file as the dispatch channel and flag it.

### The docs/KM workload (decision 5), concretely
A second `workload.yaml` whose fronts are a **completely different taxonomy** from the
demoRef1 example's subsystem fronts — proving the spec isn't secretly shaped around one
kind of front:

- `mgr` — owns a docs task ledger (same board engine), picks the next doc/section.
- `scribe` — sole writer of the knowledge output (the vault / `docs/`), as in demoRef1.
- `ask` — read‑only Q&A over the corpus.
- `wrk` with **fronts = documentation source groups** (e.g. `api`, `guides`, `reference`)
  instead of the demo's service subsystems, so per‑front pinning is tested on an unrelated
  front set.

If `mgr`/`scribe`/`ask` generalize from the demoRef1 example to docs with only prompt +
`fronts` changes, the spec is proven general.

---

## 9. What you get if this is approved

- **A workload is now a file, not a fork.** Any project — demoRef1, a bench‑wide refactor, a
  docs team — declares roles, fronts, a board and shared state in one `workload.yaml` and
  gets a standing, SendMessage‑coordinated, restart‑surviving team with `wrk up`. The
  thing that took a day of bespoke shell for demoRef1 becomes a 30‑line YAML.
- **Every good property of the demoRef1 design is preserved, by construction:** one ledger /
  one manager / pinned workers, native SendMessage with no polling or idle burn, scribe as
  sole knowledge writer, read‑only `ask`, durable files as truth, close‑and‑resume.
- **A real cockpit** (v1 Stage 2): a dark, dockable React workbench where you click a role
  to focus its live terminal, watch several workers at once, pin the manager,
  split/tab/hide/restore, flip between Manager‑Focus and Worker‑Grid presets, and read the
  board/findings/diary beside the terminals — **without ever risking the agents**, because
  opening a panel can't start or stop anything.
- **A self‑contained, portable deliverable.** Everything to build it lives under `solwrk/`:
  the plan, the vendored example (`reference/demoRef1-ops/`), and the cockpit concept
  (`ref0Gpt.md`). Move the folder to any host and implement there; the clean‑room stack
  (Node/Fastify + Vite/React) depends on nothing bench‑specific. On a solBench host you
  *additionally* get the mainBench dock and theme parity (D6); elsewhere those simply don't
  apply.
- **The browser stays optional.** Layer A is fully headless (tmux or Terminator). The
  cockpit is a convenience on top, exactly as you asked.
- **ref0Gpt's discipline, kept:** the session registry, PTY broker, lifecycle‑ownership
  boundaries and its full acceptance‑test list become our contract — the concept and its
  guardrails, built exactly on the stack it specifies.

**First move:** Stage 0 + Stage 1 — scaffold `solwrk/{frontend,backend}` and ship the
`workloads` kit by porting the vendored demoRef1 example to `demoRef1.yaml` — which proves the
generalization end to end before a single line of Dockview is written.
