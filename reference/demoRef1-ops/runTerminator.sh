#!/usr/bin/env bash
# ops/runTerminator.sh — spin up the whole demoRef1 agent workload inside a single
# Terminator window, one native pane per agent, so you can click into any of them
# and talk to it directly. Same roles as plane.sh, but GUI panes instead of tmux.
#
#   ops/runTerminator.sh                        # panes: mgr scribe ask wrk-gateway wrk-ingest
#   ops/runTerminator.sh gateway ingest scheduler  # choose the worker fronts
#
# It writes a throwaway layout to ops/.gen/terminator.config and launches
#   terminator -g <that> -l demoRef1
# so your own ~/.config/terminator/config is never touched.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OPS="$ROOT/ops"; GEN="$OPS/.gen"; CFG="$GEN/terminator.config"

command -v terminator >/dev/null || { echo "terminator not installed"; exit 1; }
if [ -z "${DISPLAY:-}" ] && [ -z "${WAYLAND_DISPLAY:-}" ]; then
  echo "No DISPLAY/WAYLAND_DISPLAY — Terminator needs a graphical session."
  echo "Use the headless path instead:  ops/plane.sh up"; exit 1
fi

targets=("$@"); [ ${#targets[@]} -eq 0 ] && targets=(gateway ingest)
panes=(mgr scribe ask)
for t in "${targets[@]}"; do panes+=("worker/$t"); done

mkdir -p "$GEN"
python3 -I "$OPS/lib/mk_terminator_layout.py" "$CFG" "$ROOT" "$OPS" "${panes[@]}"
echo "layout -> $CFG"
echo "panes  : mgr scribe ask ${targets[*]/#/wrk-}"
echo "launching Terminator (close the window to stop the agents; the board under ops/ persists)"
exec terminator -g "$CFG" -l demoRef1
