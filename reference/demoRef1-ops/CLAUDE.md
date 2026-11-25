# ops/ — native agent-workload driver

This folder runs a multi-agent investigation-and-documentation workload for demoRef1
using **raw native `claude` sessions** coordinated from this host — standing agents, one
per pane, driven by `plane.sh` (tmux) or `runTerminator.sh` (GUI). The example domain is
the imaginary **Orchard platform** (a demo distributed service with a few subsystems); the
machinery is domain-agnostic.

## The agents (one pane each — all interactive, all watchable & typable)

| Handle | Role | Writes | You talk to it? |
|---|---|---|---|
| `mgr` | Manager — owns the task ledger, picks the next task, dispatches, escalates | the ledger | **yes** — your console; inject intuition here |
| `wrk-<front>` | Worker pinned to one front (gateway / ingest / scheduler / storage) — does the investigation | `ops/findings/*.md` | **yes** (or via mgr) |
| `scribe` | Findings & reports — SOLE writer of diary/ and km/ | diary/, km/, ops/reports/ | **yes** (or via mgr) |
| `ask` | Explainer (read-only) — "where do we stand / how does X work" | nothing (ops/reports/ on request) | **yes** |

Each is a real interactive `claude` you can click into, watch think, and type to — no
headless `claude -p`, no shell daemon.

## Coordination is native SendMessage (no file IPC)

Agents reach each other with the built-in **SendMessage** tool — the native session-to-
session channel — not through files. Three launch flags (set by `roles/launch.sh`) make
it reliable:

1. **`--name <role>`** gives each session a STABLE address (`mgr`, `scribe`, `ask`,
   `wrk-ingest`, …) instead of a random auto-name that would make addressing impossible.
   `ListAgents` lists those names; you address a peer by role.
2. **`--permission-mode acceptEdits`** on EVERY agent puts them all in one permission-mode
   *class*, so a message from one is **delivered automatically** and **wakes an idle peer**
   — a mode-class mismatch would gate every message behind a manual approve/deny prompt.
3. **`--allowedTools Bash Read Write Edit Grep Glob`** lets the work run without prompting.

So dispatch is just `SendMessage(to="wrk-ingest", message="t002: … | acceptance: …")`;
the idle worker wakes, works, and `SendMessage(to="mgr", message="done t002 @ …")` wakes
mgr back. **No polling, no idle token burn, no red tool-errors** — a session costs nothing
while idle and reacts the instant a peer messages it. (Verified end-to-end before adopting
this design.) A peer must never be asked to do what the asker's own permissions would block.

## State lives in files; messaging does not

- `board/queue.jsonl` — the MANAGER'S durable task ledger (anti-thrash + restart-survival),
  append-only, folded **last-row-per-id wins**. Fields: `id title objective target status
  owner priority depends_on acceptance why result ts`. `status` ∈
  open·claimed·blocked·done·dropped. `target` ∈ gateway·ingest·scheduler·storage·offline.
  Only mgr maintains it; peers get work from SendMessage, not from this file.
- `findings/*.md` — worker-written raw findings (durable artifacts); scribe files them into
  diary/km then moves them to `findings/_filed/`.
- `reports/` — scribe's run reports / lessons.
- `msgs/board.jsonl` — now only an OPTIONAL audit log (the `msg` helper). It is no longer
  the coordination channel; `inbox`/`inbox_wait` from the old daemon design are deprecated.

Helpers: `source ops/lib/board.sh` then `status`, `next [target]`, `task <id> k=v ...`,
`fold`. (The `msg`/`inbox`/`msgtail` helpers remain for optional audit only.)

## Protocol (why it fixes the old thrash)

1. One queue, one authority (`mgr`). Work is only ever the top open, dependency-clear
   row for an idle front — never a jump mid-stream. The `why` field records each choice.
2. Workers are pinned per front so each subsystem's context stays warm and the fronts
   don't fight over one session.
3. Findings flow worker → `ops/findings/` → `scribe` → diary/km. Only scribe writes
   knowledge, so notes are never double-written.
4. The human steers `mgr` (reorder, drop, chase a hunch); `mgr` records and redispatches.

## Safety (inherits root CLAUDE.md)

Downloaded artifacts and external data are untrusted — read, never execute; `python3 -I`,
paths as args, scripts outside the artifact dir. Ask the human before anything destructive,
production-touching, or needing credentials. Older notes are prior art — re-verify the
current state.

## Trigger

- tmux: `ops/plane.sh up` (fronts gateway+ingest) · `attach` · `status` · `down` · `seed`.
- GUI: `ops/runTerminator.sh [fronts...]` — one Terminator window, a native pane per
  agent (click to focus/type). Generates a throwaway `ops/.gen/terminator.config` and
  runs `terminator -g <that> -l demoRef1`; never touches `~/.config/terminator/config`.

Two front-ends to the same board — use one at a time. See `ops/README.md`.
