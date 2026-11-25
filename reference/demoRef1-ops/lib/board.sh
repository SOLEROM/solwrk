#!/usr/bin/env bash
# ops/lib/board.sh — the board helpers. Source this file.
#
# The board is the authoritative, durable state of the workload. It is two
# append-only JSON-Lines files, folded tolerantly (last row per id wins):
#   board/queue.jsonl   one row per task, appended on every state change
#   msgs/board.jsonl    one row per message between agents / the human
# SendMessage between sessions is the fast path; THIS is the truth. A malformed
# row is skipped by the fold, never fatal.
# Sourced by bash OR zsh (the agents' shell). No `set -u`: it must not alter the
# caller's shell. OPS is found by walking up for the ops marker, shell-agnostically.
_ops_find() {
  local d="$PWD"
  while [ "$d" != "/" ]; do
    [ -f "$d/ops/lib/board.sh" ] && { printf '%s\n' "$d/ops"; return; }
    [ -f "$d/lib/board.sh" ] && [ -d "$d/board" ] && { printf '%s\n' "$d"; return; }
    d="$(dirname "$d")"
  done
  printf '%s\n' "$PWD/ops"
}
OPS="${DEMOREF1_OPS:-$(_ops_find)}"
QUEUE="$OPS/board/queue.jsonl"
MSGS="$OPS/msgs/board.jsonl"

# --- low-level locked append -------------------------------------------------
_append() { # _append FILE JSONLINE
  local f="$1" line="$2"
  jq -ce . >/dev/null 2>&1 <<<"$line" || { echo "board: bad json, not appended: $line" >&2; return 1; }
  exec 9>>"$f.lk"; flock 9; printf '%s\n' "$(jq -c . <<<"$line")" >>"$f"; flock -u 9; exec 9>&-
}

# --- queue -------------------------------------------------------------------
# A task row (fields beyond id may be omitted; the fold keeps the last value seen):
#   id        t001...            stable task id
#   title     short line
#   objective slug from diary/system.md ranked objectives (e.g. map-api)
#   target    gateway | ingest | scheduler | storage | offline   which front it runs on
#   status    open | claimed | blocked | done | dropped
#   owner     agent handle that claimed it (wrk-gateway ...)
#   priority  integer, lower = sooner
#   depends_on [ "t000", ... ]
#   acceptance one line: what "done" means
#   why       the manager's reason this is next (audit trail vs. task-thrash)
#   result    path to the filed finding / short outcome
#   ts        ISO8601, set automatically

task() { # task id k=v k=v ...   (appends a partial row; merges into the fold)
  local id="$1"; shift
  local row; row="$(jq -nc --arg id "$id" --arg ts "$(date -Is)" '{id:$id,ts:$ts}')"
  local kv k v
  for kv in "$@"; do k="${kv%%=*}"; v="${kv#*=}"
    if jq -e . >/dev/null 2>&1 <<<"$v"; then  # value is itself valid JSON (number/array/object)
      row="$(jq -c --arg k "$k" --argjson v "$v" '.[$k]=$v' <<<"$row")"
    else                                       # plain string
      row="$(jq -c --arg k "$k" --arg v "$v" '.[$k]=$v' <<<"$row")"
    fi
  done
  _append "$QUEUE" "$row"
}

# The fold: merge all rows of an id (deep-merge, later fields win), so a partial
# status update keeps the fields set earlier. Reused by fold/status/next.
_FOLD='group_by(.id)|map(reduce .[] as $r ({}; . * $r))'

fold()   { jq -s "$_FOLD" "$QUEUE" 2>/dev/null; }                            # full folded array
status() { # human table, by priority then status
  jq -rs "$_FOLD"'|sort_by(.priority//99,.status)[]
          | [(.status//"?"),(.priority//"-"|tostring),(.target//"-"),(.objective//"-"),.id,(.title//"")]
          | @tsv' "$QUEUE" 2>/dev/null | column -t -s $'\t'
}
next() { # the top open, dependency-free task for an optional target
  local tgt="${1:-}"
  jq -rs --arg tgt "$tgt" '
    ('"$_FOLD"') as $all
    | ($all|map(select(.status=="done").id)) as $done
    | $all
    | map(select(.status=="open"
            and ((.depends_on//[])-$done|length)==0
            and ($tgt=="" or .target==$tgt)))
    | sort_by(.priority//99)[0] // empty
    | [.id,(.target//"-"),(.title//"")]|@tsv' "$QUEUE" 2>/dev/null
}

# --- messages (DEPRECATED audit log) -----------------------------------------
# Agents now coordinate with the native SendMessage tool (stable --name + shared
# --permission-mode class), NOT these files. msg/inbox/inbox_wait/msgtail remain only
# as an optional append-only audit trail; nothing in the live workload reads them.
msg() { # msg FROM TO KIND TEXT   kind: dispatch|done|blocked|ask|approve|finding|note
  _append "$MSGS" "$(jq -nc --arg f "$1" --arg t "$2" --arg k "$3" --arg x "$4" --arg ts "$(date -Is)" \
    '{ts:$ts,from:$f,to:$t,kind:$k,text:$x}')"
}
inbox() { # inbox HANDLE [n]   — messages addressed to HANDLE or "all"
  local who="$1" n="${2:-20}"
  jq -rc --arg who "$who" 'select(.to==$who or .to=="all")' "$MSGS" 2>/dev/null \
    | tail -n "$n" | jq -r '[.ts,(.from+"→"+.to),.kind,.text]|@tsv' | column -t -s $'\t'
}
inbox_wait() { # inbox_wait HANDLE [max_seconds] — return the next UNSEEN msg to HANDLE,
  # blocking until one lands. Return 0 with the message, 1 on timeout. The event-driven
  # intake for workers/scribe: no tmux, no SendMessage, no peer names — just the board file.
  # A persistent per-handle cursor means an already-posted dispatch is caught on the first
  # call (no race with mgr posting first) and no message is ever processed twice.
  local who="$1" max="${2:-0}" cur n new waited=0 curf
  curf="$OPS/msgs/.cursor.$who"   # separate stmt: $who must be assigned before use (set -u)
  cur=$(cat "$curf" 2>/dev/null || echo 0)
  n=$(wc -l <"$MSGS" 2>/dev/null || echo 0); [ "${cur:-0}" -gt "${n:-0}" ] && cur=0  # file truncated
  while :; do
    n=$(wc -l <"$MSGS" 2>/dev/null || echo 0)
    if [ "${n:-0}" -gt "${cur:-0}" ]; then
      new=$(tail -n +$((cur+1)) "$MSGS" 2>/dev/null \
            | jq -rc --arg who "$who" 'select(.to==$who or .to=="all")|[.ts,(.from+"→"+.to),.kind,.text]|@tsv')
      cur=$n; printf '%s' "$cur" >"$curf"
      [ -n "$new" ] && { printf '%s\n' "$new" | column -t -s $'\t'; return 0; }
    fi
    [ "$max" -gt 0 ] && [ "$waited" -ge "$max" ] && { echo "(no message in ${max}s)"; return 1; }
    sleep 2; waited=$((waited+2))
  done
}
msgtail() { tail -n "${1:-20}" "$MSGS" 2>/dev/null | jq -r '[.ts,(.from+"→"+.to),.kind,.text]|@tsv' | column -t -s $'\t'; }
