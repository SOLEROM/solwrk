# reference/ — frozen source material for solWrk

This folder makes `solwrk/` **self‑contained and portable**: everything `plan0.md`
generalizes from is copied here, so the plan can be read and implemented on another host
with no access to any outside project. Nothing here is live project data — only the
reusable *machinery* and its docs. The worked example uses a neutral demo domain (the
imaginary **Orchard platform**, with fronts `gateway`/`ingest`/`scheduler`/`storage`); the
machinery itself is domain‑agnostic.

## What's here

### `demoRef1-ops/` — the worked example being generalized
A hand‑built agent workload (`demoRef1`) that `plan0.md` turns into a general platform. It
is the **"before"** picture; Layer A of the plan is this, lifted into a
`solBench/workloads/` kit and driven by one `workload.yaml`.

| File | What it is | Role in the plan |
|---|---|---|
| `README.md` | operator quickstart for the demoRef1 workload | the UX Layer A must preserve |
| `CLAUDE.md` | the board protocol + agent roster, prose form | source of the ownership/coordination contracts |
| `plane.sh` | tmux driver: `up/down/attach/status/seed/task` | generalized into the `wrk` CLI (§4.2) |
| `runTerminator.sh` | GUI front‑end: one Terminator window, native pane per agent | the no‑browser path (`wrk gui`) |
| `roles/launch.sh` | the per‑pane command builder (the "whole trick") | generalized, spec‑driven, in §4.2 |
| `roles/{mgr,scribe,ask,worker}.md` | the four role system prompts | become spec‑referenced `prompt:` files |
| `lib/board.sh` | append‑only JSONL ledger engine + fold/status/next | kept **verbatim** as the ledger engine (D3) |
| `lib/mk_terminator_layout.py` | binary‑tree Terminator layout generator | reused by `wrk gui` |

Deliberately **not** copied: `board/queue.jsonl` (live ledger), `findings/`, `reports/`,
`msgs/`, `.gen/`, `diary/`+`km/` — those are project content, not platform machinery.

## The three load‑bearing ideas (read these before implementing)

Everything else is detail; the platform exists to make these reusable:

1. **Standing interactive sessions, one per pane**, each a real `claude --name <role>` you
   can watch and type to — not headless `-p`, not a daemon. Context stays warm.
2. **Native `SendMessage` is the only coordination channel.** It works because every agent
   shares two launch properties (set in `roles/launch.sh`):
   - a **stable `--name`** (`mgr`, `scribe`, `ask`, `wrk-<front>`) so peers address each
     other by role via `ListAgents`/`SendMessage`, not a random auto‑name;
   - the **same `--permission-mode` class** (`acceptEdits`) so a message is delivered
     automatically and **wakes an idle peer** — no polling, no idle token burn, no file IPC.
   The board files are durable truth; messaging is the fast path.
3. **One ledger, one manager, workers pinned one‑per‑front.** `mgr` owns
   `board/queue.jsonl` (append‑only, folded last‑row‑per‑id‑wins), picks the single next
   dependency‑clear task for an idle front, and records *why*. `scribe` is the sole writer
   of knowledge; `ask` is read‑only. This cures the old failure of one session thrashing
   across fronts and losing the thread.

## Also in this folder's parent
- `../ref0Gpt.md` — the GPT‑suggested cockpit concept (tmux + Dockview observability
  workbench) that `plan0.md` adopts for Layer B (the clean‑room React/Fastify app).
- `../plan0.md` — the plan itself; self‑contained, cites only files under `solwrk/`.
