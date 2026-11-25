# ops/ — how to run the demoRef1 agent workload

Native multi-agent investigation workload for demoRef1 — a standing team of `claude`
sessions, no external platform. See `CLAUDE.md` for the board protocol and the agent
roster; this file is the operator's quickstart. The example domain is the imaginary
**Orchard platform** (a demo distributed service); the machinery is domain-agnostic.

## Architecture

The workload is a small team of **independent, interactive `claude` sessions** (one per
pane/window), each booted with a different role prompt (`roles/*.md`). They do not share a
context; they coordinate with the **native `SendMessage` tool** — the built-in session-to-
session channel, not files. Each is launched with a stable `--name` (so a peer is addressed
by role — `mgr`, `scribe`, `wrk-ingest` — via `ListAgents`/`SendMessage`, not a random
auto-name) and the **same `--permission-mode`** (so a message is delivered automatically
and *wakes an idle peer* with no approval prompt, no polling, no idle cost). A design goal
is curing the old failure where a single session jumped from task to task across different
areas and lost the thread: here there is **one ledger and one manager**, and **workers are
pinned to one front each** so their subsystem context stays warm. Every agent is a real
interactive session you can click into, watch, and type to directly.

### The agents

- **`mgr` — the manager (you talk to this one).**
  Owns the task ledger (`board/queue.jsonl` — its own durable bookkeeping). Each pass it reads the ledger plus
  `diary/system.md` (ranked objectives) and `diary/trials/README.md` (status), picks the
  *single* next task — the top-priority `open` row whose dependencies are met, for a front
  whose worker is idle — and dispatches it. It never runs two tasks on one front at once,
  and records *why* it chose each task in the row. It escalates to you for blocks, repeat
  failures, cross-front calls, or anything destructive. This is your console:
  type your intuition here ("drop t003, map the storage layer first") and it reorders,
  records the reason, and redispatches. It coordinates and records — it does not investigate.

- **`wrk-<front>` — the workers (one per subsystem: gateway, ingest, scheduler, storage).**
  Each does the actual investigation / code reading / checks for the task `mgr` hands it, on
  *its* front only. The pane is a persistent interactive session that **sits idle until
  `mgr` sends it a dispatch with `SendMessage`** — that message wakes it, with no polling,
  no idle token burn and no red errors. Its context stays warm across tasks because it is
  one long-lived session (not re-spawned per task). The worker re-verifies the current
  state, writes a raw finding to `ops/findings/<taskid>-*.md`, `SendMessage`s `done`/`blocked`
  back to `mgr`, and goes idle again; it never writes into `diary/`+`km/` itself.

- **`scribe` — the findings & reports agent (sole writer of knowledge).**
  The *only* agent that writes `diary/` and `km/`, so notes are never double-written. It
  picks up raw worker findings, normalizes them into the right `km/` topic, updates the
  matching `diary/trials/` page and the dashboard, records reusable lessons, and writes
  run reports to `ops/reports/`. It preserves each finding's command/output citation so a
  fact stays checkable. It writes knowledge — it does not investigate or dispatch.

- **`ask` — the explainer (read-only).**
  The native deepTalk/planning agent. Read-only on the whole project. Ask it "where do we
  stand?" or "how does the gateway route a request to ingest?" and it answers in plain
  language with citations, drawn from `diary/system.md`, the trials, the live board, `km/`,
  and project memory. It separates proven from inferred and names what is unknown. Routing
  stays with `mgr`; `ask` only explains (and can hand a concrete proposal to `mgr` on request).

### How they work together

```
      you ──type / SendMessage──▶  mgr ──SendMessage dispatch──▶  wrk-<front>
       ▲  "where do we stand?"      │  owns queue.jsonl ledger       │ investigates the subsystem
       │                            │  reads system.md + trials       │ writes ops/findings/*.md
       └──── ask (read-only) ◀──────┘◀── SendMessage done/blocked ─── ┘  (wakes mgr)
                                    │
                                    └── SendMessage "file it" ──▶ scribe ──▶ diary/ + km/ + trials dashboard
```

1. You steer `mgr`; `mgr` keeps the ledger aligned to the ranked objectives.
2. `mgr` `SendMessage`s one task to the idle worker for its front; the message wakes it.
3. The worker does the work and drops a raw finding; it `SendMessage`s the result to `mgr`,
   which wakes `mgr`.
4. `mgr` `SendMessage`s `scribe` to file it; `scribe` folds it into `diary/`+`km/` and
   updates status.
5. Anyone (usually you) asks `ask` for a cited, plain-language read of the state.

Messaging is native and in-memory, so it does not persist — but the durable state does:
`board/queue.jsonl` (mgr's ledger) and `ops/findings/*.md` are append-only files. Close the
window and reopen with `plane.sh up` / `runTerminator.sh`: `mgr` re-reads the ledger and the
workload picks up where it left off. (A message in flight at shutdown is simply re-issued by
`mgr` from the ledger — there is no queue of unread messages to lose.)

## Start it (from the project root)

```
ops/plane.sh up                    # fronts gateway + ingest (default)
ops/plane.sh up gateway ingest scheduler  # add a scheduler worker
ops/plane.sh attach                # jump into the tmux session `demoRef1`
```

`up` opens tmux session `demoRef1` with a pane per role: `mgr`, `scribe`, `ask`, and one
`wrk-<front>` per front. Each pane is a real `claude` booted with its role prompt
(`roles/*.md`) via `--append-system-prompt`. Move between panes with `Ctrl-b n/p` or
`Ctrl-b w`; detach with `Ctrl-b d` (everything keeps running); re-attach any time.

### Or: one Terminator window, native panes (GUI)

```
ops/runTerminator.sh                       # panes: mgr scribe ask wrk-gateway wrk-ingest
ops/runTerminator.sh gateway ingest scheduler  # choose the worker fronts
```

Opens a single **Terminator** window with each agent in its own native pane — click
any pane to focus it and type to that agent (mouse focus + native scrollback, no tmux
keys). It generates a throwaway layout at `ops/.gen/terminator.config` and launches
`terminator -g <that> -l demoRef1`, so your own `~/.config/terminator/config` is never
touched. Needs a graphical session (`$DISPLAY`/Wayland). If an agent exits, its pane
drops to a shell (it isn't closed) so you can relaunch it. **Closing the window stops
the agents**; the board under `ops/` persists, so `ops/plane.sh up` or
`ops/runTerminator.sh` resumes from it. (tmux and Terminator are two front-ends to the
same workload — use one at a time.)

## Drive it

- **Live in the `mgr` pane.** Tell it what to do ("import the open items, start on the
  gateway API map"). It reads `diary/system.md` + `diary/trials/README.md`, builds
  the queue, and dispatches one task per idle front.
- **Inject intuition** any time by typing in `mgr`: *"drop t003, map the storage layer
  first."* It reorders, records `why`, redispatches.
- **Ask `ask`** ("where do we stand? how does the gateway route to ingest?") for a plain,
  cited answer — read-only, never changes state.
- **Findings** land in `ops/findings/`; `scribe` files them into `diary/`+`km/` and keeps
  `diary/trials/README.md` current.

## Peek without attaching

```
ops/plane.sh status             # folded task board + recent messages + live panes
source ops/lib/board.sh; status # just the task table
ops/plane.sh seed               # drop 3 example tasks to see the shape
```

## Hand-edit the ledger (rare)

```
ops/plane.sh task t004 title="..." objective=map-api target=gateway priority=2 status=open
```

Rows are append-only; a new row for the same `id` supersedes the old (last wins). To make
a worker *act*, don't edit a file — tell `mgr` (type in its pane), and it dispatches via
`SendMessage`. The old `ops/plane.sh msg …` writes only to the optional audit log now.

## Stop

```
ops/plane.sh down               # kills the session; board (queue, msgs, findings) persists
ops/plane.sh up                 # resumes from the board
```

## Notes / limits

- **SendMessage is the coordination channel**; it works because all agents share a stable
  `--name` and one `--permission-mode` class (see Architecture). If `ListAgents` doesn't
  show an agent, that pane isn't up — relaunch it; there is no file-polling fallback to
  mask a down agent. Never ask a peer to do what your own permission settings would block.
- Needs `tmux`, `jq`, `flock` (all present on this host) and `claude` on PATH.
- This is the self-contained variant: `ops/` holds the ledger + raw findings; `diary/`+`km/`
  are updated by `scribe` at milestones only.
