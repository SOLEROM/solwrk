#!/usr/bin/env bash
# run.sh — start the solWrk cockpit on this machine (loopback only, unless --public).
#
#   ./run.sh [--port N] [--public] [--skip-deps] [--rebuild] [--workload FILE]...
#     --port N         listen on port N (default: the number in .port, 6009)
#     --public         listen on every network interface, not only 127.0.0.1 (trusted LAN only:
#                      plain HTTP; the token is still required)
#     --skip-deps      never install or build; fail if the build is missing
#     --rebuild        build even if the build looks current
#     --workload FILE  always show this workload file in the tree (repeatable)
#
# The cockpit only watches and attaches. Agents are started by `wrk up` (or from the
# cockpit, which calls `wrk`), live in tmux, and keep running when this script stops.
# Remote use over an untrusted network: ssh -L 6009:127.0.0.1:6009 <host>, then open the link locally.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$HERE"

PORT=""; SKIP_DEPS=0; REBUILD=0; EXTRA=()
while [ $# -gt 0 ]; do
  case "$1" in
    --port) PORT="${2:?--port needs a number}"; shift ;;
    --skip-deps) SKIP_DEPS=1 ;;
    --rebuild) REBUILD=1 ;;
    --workload) EXTRA+=(--workload "$(cd "$(dirname "${2:?--workload needs a file}")" && pwd)/$(basename "$2")"); shift ;;
    --public) EXTRA+=(--public) ;;
    -h|--help) sed -n '2,15p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "run.sh: unknown option: $1" >&2; exit 2 ;;
  esac
  shift
done
[ -n "$PORT" ] || PORT="$(tr -d '[:space:]' < .port 2>/dev/null || true)"
[ -n "$PORT" ] || PORT=6009

command -v node >/dev/null 2>&1 || { echo "run.sh: Node.js is not installed. Run ./install.sh first." >&2; exit 1; }
command -v tmux >/dev/null 2>&1 || { echo "run.sh: tmux is not installed." >&2; exit 1; }

newer_sources() { # true if any source file is newer than the build marker $1
  [ -n "$(find "${@:2}" -type f -newer "$1" -print -quit 2>/dev/null)" ]
}

if [ "$SKIP_DEPS" = 1 ]; then
  [ -f dist/backend/src/server.js ] && [ -f frontend/dist/index.html ] || { echo "run.sh: not built, and --skip-deps was given. Run ./install.sh." >&2; exit 1; }
else
  if [ ! -d node_modules ] || [ package-lock.json -nt node_modules ]; then
    echo "[setup] installing dependencies"
    npm ci --no-audit --no-fund
    touch node_modules
    REBUILD=1
  fi
  if [ "$REBUILD" = 1 ] || [ ! -f dist/backend/src/server.js ] || newer_sources dist/backend/src/server.js shared/src runner/src backend/src; then
    echo "[setup] building the runner and the backend"
    npm run -s build:node
    touch dist/backend/src/server.js
  fi
  if [ "$REBUILD" = 1 ] || [ ! -f frontend/dist/index.html ] || newer_sources frontend/dist/index.html frontend/src frontend/index.html shared/src/protocol.ts; then
    echo "[setup] building the cockpit frontend"
    npm run -s build:web
  fi
fi

exec node dist/backend/src/server.js --port "$PORT" ${EXTRA[@]+"${EXTRA[@]}"}
