#!/usr/bin/env bash
# install.sh — set solWrk up on this host: check prerequisites, install pinned dependencies,
# build the runner and the cockpit, and put `wrk` on PATH. Safe to run again.
#
#   ./install.sh [--no-link] [--test] [--bin-dir DIR]
#     --no-link      do not link `wrk` into the bin directory
#     --bin-dir DIR  where to link `wrk` (default: ~/.local/bin)
#     --test         run the test suite after building (needs tmux; starts no real agents)
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$HERE"

LINK=1; TEST=0; BIN_DIR="${HOME}/.local/bin"
while [ $# -gt 0 ]; do
  case "$1" in
    --no-link) LINK=0 ;;
    --test) TEST=1 ;;
    --bin-dir) BIN_DIR="${2:?--bin-dir needs a directory}"; shift ;;
    -h|--help) sed -n '2,9p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "install.sh: unknown option: $1" >&2; exit 2 ;;
  esac
  shift
done

say()  { printf '[install] %s\n' "$*"; }
fail() { printf '[install] ERROR: %s\n' "$*" >&2; exit 1; }
have() { command -v "$1" >/dev/null 2>&1; }

# ---- prerequisites ---------------------------------------------------------------------
have node || fail "Node.js is not installed. solWrk needs Node 20 or newer (22 recommended)."
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
[ "$NODE_MAJOR" -ge 20 ] || fail "Node $(node -v) is too old. solWrk needs Node 20 or newer."
have npm  || fail "npm is not installed."
have tmux || fail "tmux is not installed. solWrk keeps every terminal in tmux (3.2 or newer)."
TMUX_VERSION="$(tmux -V | sed 's/[^0-9.]//g')"
TMUX_OK="$(printf '%s\n' "$TMUX_VERSION" | awk -F. '{ print (($1 > 3) || ($1 == 3 && $2 >= 2)) ? 1 : 0 }')"
[ "$TMUX_OK" = 1 ] || fail "tmux $TMUX_VERSION is too old. solWrk needs tmux 3.2 or newer."
say "node $(node -v), npm $(npm -v), tmux $TMUX_VERSION"
have claude || say "note: the 'claude' command is not on PATH. Shell roles work; Claude roles need Claude Code installed."
if ! have python3 || ! have make || ! { have g++ || have c++; }; then
  say "note: python3, make or a C++ compiler is missing. They are only needed if node-pty has no prebuilt binary for this host."
fi

# ---- dependencies and build ------------------------------------------------------------
say "installing pinned dependencies (npm ci)"
npm ci --no-audit --no-fund || fail "npm ci failed. If node-pty failed to compile, install python3, make and g++ and run this again."
node -e "require('node-pty')" 2>/dev/null || fail "node-pty did not load. Install python3, make and g++, then run: npm rebuild node-pty"
say "building the runner and the backend"
npm run -s build:node
say "building the cockpit frontend"
npm run -s build:web
chmod +x bin/wrk run.sh install.sh

# ---- wrk on PATH -----------------------------------------------------------------------
if [ "$LINK" = 1 ]; then
  mkdir -p "$BIN_DIR"
  ln -sfn "$HERE/bin/wrk" "$BIN_DIR/wrk"
  say "linked $BIN_DIR/wrk"
  case ":$PATH:" in
    *":$BIN_DIR:"*) ;;
    *) say "note: $BIN_DIR is not on your PATH. Add it, or call $HERE/bin/wrk directly." ;;
  esac
fi

if [ "$TEST" = 1 ]; then
  say "running the test suite"
  npx vitest run
fi

cat <<EOT

[install] done.

  Check an example workload:   bin/wrk check workloads/orchard/workload.yaml
  Start it (real Claude agents): bin/wrk up workloads/orchard/workload.yaml
  Start the cockpit:           ./run.sh        (prints the sign-in link; loopback only)

  See README.md for writing your own workload.yaml.
EOT
