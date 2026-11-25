#!/usr/bin/env bash
# ops/roles/launch.sh ROLE [TARGET] — start ONE agent pane of the workload.
#
# Every role is now a real INTERACTIVE `claude` session you can watch think and
# type into — no headless `claude -p`, no shell daemon. The agents reach each
# other with the native SendMessage tool, which wakes an IDLE session the instant
# a peer messages it (verified) — so there is no polling, no idle token burn and
# no red tool-errors. Three launch flags make that work and are the whole trick:
#
#   --name <handle>              a STABLE address (mgr, ask, scribe, wrk-ingest…)
#                                so peers can SendMessage by role, not by a random
#                                auto-name that would make addressing impossible.
#   --permission-mode acceptEdits  ALL agents share one permission-mode *class*, so a
#                                dispatch from one agent is delivered to another
#                                AUTOMATICALLY (a mode-class mismatch would gate every
#                                message behind a manual approve/deny prompt).
#   --allowedTools <list>        the work itself (Bash/Edit/…) runs without prompting.
#
# Used by plane.sh (tmux) and runTerminator.sh (GUI) as each pane's command.
set -uo pipefail
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; OPS="$(cd "$DIR/.." && pwd)"
ROOT="$(cd "$OPS/.." && pwd)"
role="${1:?role required: mgr|ask|scribe|worker}"; target="${2:-}"

keepalive() { echo; echo "[$role${target:+/$target} exited — shell; re-run: ${HOLD:+HOLD=1 }$0 $role ${target}]"; exec "${SHELL:-/usr/bin/zsh}" -i; }

# --- stable name + tool allow-list per role ---------------------------------
case "$role" in
  mgr)    NAME="mgr";             TOOLS=(Bash Read Write Edit Grep Glob) ;;
  scribe) NAME="scribe";          TOOLS=(Bash Read Write Edit Grep Glob) ;;
  ask)    NAME="ask";             TOOLS=(Bash Read Grep Glob) ;;   # read-only: no Write/Edit
  worker)
    [ -n "$target" ] || { echo "launch: worker needs a front (gateway|ingest|scheduler|storage)"; exit 2; }
    NAME="wrk-$target";           TOOLS=(Bash Read Write Edit Grep Glob) ;;
  *) echo "launch: unknown role '$role' (expected mgr|ask|scribe|worker)"; exit 2 ;;
esac

prompt="$(cat "$DIR/$role.md")"
[ "$role" = worker ] && prompt="$prompt

FRONT=$target — you are the worker pinned to this front; your SendMessage name is $NAME. Act only on this front."

# --- the one-line boot turn (what the agent does the moment it comes up) -----
case "$role" in
  mgr)    INITIAL="BOOT: You are the manager, SendMessage name \`mgr\`. 1) Run \`ListAgents\` to see which agents are up (they have stable role names now: scribe, ask, wrk-<front>). 2) Run \`source ops/lib/board.sh; status\` and skim diary/system.md + diary/trials/README.md. 3) Give me the current state and the top 3 next tasks, then WAIT for my direction. Dispatch by SendMessage to the worker's name; track every task in the queue ledger. Do not poll — workers' \`done\` messages arrive on their own and wake you." ;;
  scribe) INITIAL="BOOT: You are \`scribe\`. Run \`source ops/lib/board.sh\`, list \`ops/findings/\`, and tell me in 2 lines what is unfiled, then wait idle. mgr will SendMessage you when a finding is ready; filing it then wakes you." ;;
  ask)    INITIAL="BOOT: You are \`ask\`, read-only. Give me a 3-line status of where the research stands right now (cite the pages), then wait idle for questions." ;;
  worker) INITIAL="BOOT: You are \`$NAME\`, idle and ready. Do NOT probe anything yet and do NOT poll. In one line tell me you are up and on which front, then wait: mgr will SendMessage you a dispatch, which wakes you to do exactly that task." ;;
esac

set -- --name "$NAME" --permission-mode acceptEdits --allowedTools "${TOOLS[@]}" --append-system-prompt "$prompt" "$INITIAL"
if [ "${HOLD:-}" = 1 ]; then claude "$@" || true; keepalive; else exec claude "$@"; fi
