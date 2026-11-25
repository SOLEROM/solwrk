#!/usr/bin/env bash
# ops/plane.sh — native driver for a demoRef1 agent workload.
#
# Opens one tmux session `demoRef1` with a pane per standing role, each a raw
# interactive `claude --name <role>` booted with its role prompt. Agents reach
# each other with the native SendMessage tool (stable `--name`, shared
# permission-mode class → auto-delivered, wakes an idle peer). The only file is
# the manager's durable task ledger `board/queue.jsonl` + finding artifacts.
#
#   ops/plane.sh up [targets...]   bring the workload up (default: gateway ingest)
#   ops/plane.sh down              kill the tmux session (board persists)
#   ops/plane.sh attach            attach to the running session
#   ops/plane.sh status            folded task board + message tail + live sessions
#   ops/plane.sh seed              create example task rows from a template
#   ops/plane.sh task  ID k=v ...  append/merge one task row
#   ops/plane.sh msg FROM TO KIND TEXT   post a message on the board
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OPS="$ROOT/ops"; SESS="demoRef1"
source "$OPS/lib/board.sh"

launch() { echo "exec '$OPS/roles/launch.sh' '$1' '${2:-}'"; }  # command string for a pane

cmd_up() {
  local targets=("$@"); [ ${#targets[@]} -eq 0 ] && targets=(gateway ingest)
  if tmux has-session -t "$SESS" 2>/dev/null; then echo "session $SESS already up — use: $0 attach"; exit 0; fi
  tmux new-session  -d -s "$SESS" -n mgr    -c "$ROOT" "$(launch mgr)"
  tmux new-window      -t "$SESS" -n scribe -c "$ROOT" "$(launch scribe)"
  tmux new-window      -t "$SESS" -n ask    -c "$ROOT" "$(launch ask)"
  local t; for t in "${targets[@]}"; do
    tmux new-window    -t "$SESS" -n "wrk-$t" -c "$ROOT" "$(launch worker "$t")"
  done
  tmux select-window -t "$SESS:mgr"
  echo "up: session '$SESS' — panes: mgr scribe ask ${targets[*]/#/wrk-}"
  echo "attach: $0 attach   (detach with Ctrl-b d; board survives)"
}
cmd_down()   { tmux kill-session -t "$SESS" 2>/dev/null && echo "down (board kept)" || echo "no session"; }
cmd_attach() { tmux attach -t "$SESS"; }
cmd_status() {
  echo "== TASKS =="; status
  echo; echo "== MESSAGES (tail) =="; msgtail 15
  echo; echo "== LIVE SESSIONS =="; tmux list-windows -t "$SESS" 2>/dev/null || echo "(not up)"
}
cmd_seed() {
  task t001 title="Map the gateway's public API surface" objective=map-api target=gateway \
       priority=1 status=open acceptance="endpoint list + auth modes documented in km" \
       why="gateway is the entry point; map it before anything downstream"
  task t002 title="Trace an ingest request end to end" objective=trace-flow target=ingest \
       priority=2 status=open acceptance="request path gateway→ingest→storage written up" \
       why="need the happy-path flow mapped before edge cases"
  task t003 title="Document the scheduler's retry/backoff policy" objective=doc-subsystem target=scheduler \
       priority=3 status=blocked depends_on='["t002"]' acceptance="retry rules written to km" \
       why="depends on the ingest flow being mapped first"
  echo "seeded t001-t003 (edit with: $0 task ID k=v ...)"; status
}

case "${1:-}" in
  up)      shift; cmd_up "$@";;
  down)    cmd_down;;
  attach)  cmd_attach;;
  status)  cmd_status;;
  seed)    cmd_seed;;
  task)    shift; task "$@";;
  msg)     shift; msg "$@";;
  *) sed -n '2,20p' "$0"; exit 1;;
esac
