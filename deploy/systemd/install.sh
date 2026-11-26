#!/usr/bin/env bash
# Installs the solWrk cockpit as a systemd user service.
# Run as the user who owns the workloads (not root), from a shell where `node`, `tmux`
# and `claude` are found: that shell's PATH is written into the unit.
#
# Usage:
#   ./install.sh                # install, enable and start; listens on every interface (--public)
#   ./install.sh --local        # listen on 127.0.0.1 only
#   ./install.sh --workload F   # always show this workload file in the tree (repeatable)
#   ./install.sh --no-start     # install and enable only
#   ./install.sh --print        # print the unit that would be written; change nothing
#   ./install.sh --uninstall    # stop, disable and remove the service
#
# The port is read from `.port` at the repo root by run.sh on every start (default 6009):
# change it with `echo 6019 > <repo>/.port`, then restart the service.
#
# Stopping or restarting the service never stops a role: roles live in tmux and the unit
# uses KillMode=process. Stop roles with `wrk down`.
#
# The sign-in link, which carries the access token, is printed to the journal:
#   journalctl --user -u solwrk -n 20
# Treat the journal and the link like a password. With --public the traffic is plain
# HTTP; use it on a trusted LAN only.
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_PATH="$(cd -- "$SCRIPT_DIR/../.." && pwd)"
SERVICE_NAME="solwrk"
PUBLIC=1; START_NOW=1; UNINSTALL=0; PRINT=0; WORKLOADS=()

while [[ $# -gt 0 ]]; do
  case "$1" in
    --local)     PUBLIC=0; shift ;;
    --public)    PUBLIC=1; shift ;;
    --workload)  WORKLOADS+=("${2:?--workload needs a file}"); shift 2 ;;
    --no-start)  START_NOW=0; shift ;;
    --print)     PRINT=1; shift ;;
    --uninstall) UNINSTALL=1; shift ;;
    -h|--help)   sed -n '2,22p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "Unknown argument: $1" >&2; exit 64 ;;
  esac
done

SERVICE_DIR="$HOME/.config/systemd/user"
SERVICE_FILE="$SERVICE_DIR/$SERVICE_NAME.service"
TEMPLATE="$SCRIPT_DIR/$SERVICE_NAME.service.template"

if [[ "$UNINSTALL" -eq 1 ]]; then
  echo "Uninstalling $SERVICE_NAME service (roles in tmux keep running)..."
  systemctl --user stop "$SERVICE_NAME" 2>/dev/null || true
  systemctl --user disable "$SERVICE_NAME" 2>/dev/null || true
  rm -f "$SERVICE_FILE"
  systemctl --user daemon-reload
  echo "Done. Service removed."
  exit 0
fi

die() { echo "ERROR: $*" >&2; exit 1; }
# Values are written into a quoted systemd line: refuse what would break out of it.
unit_safe() { [[ "$1" != *$'\n'* && "$1" != *'"'* && "$1" != *'\'* && "$1" != *'$'* ]]; }

[[ -f "$TEMPLATE" ]] || die "service template not found at $TEMPLATE"
[[ -x "$PROJECT_PATH/run.sh" ]] || die "run.sh not found or not executable at $PROJECT_PATH/run.sh"
[[ "$PROJECT_PATH" != *[[:space:]]* ]] && unit_safe "$PROJECT_PATH" || die "the repo path must not contain spaces, quotes, backslashes or \$: $PROJECT_PATH"
[[ -f "$PROJECT_PATH/dist/backend/src/server.js" && -f "$PROJECT_PATH/frontend/dist/index.html" ]] \
  || die "solWrk is not built. Run $PROJECT_PATH/install.sh first."
command -v node >/dev/null 2>&1 || die "node is not on PATH in this shell"
command -v tmux >/dev/null 2>&1 || die "tmux is not on PATH in this shell"
unit_safe "$PATH" || die "PATH contains a quote, backslash, \$ or newline and cannot be written into a unit"

EXTRA_ARGS=""
[[ "$PUBLIC" -eq 1 ]] && EXTRA_ARGS+=" --public"
for w in ${WORKLOADS[@]+"${WORKLOADS[@]}"}; do
  [[ -f "$w" ]] || die "workload file not found: $w"
  abs="$(cd -- "$(dirname -- "$w")" && pwd)/$(basename -- "$w")"
  [[ "$abs" != *[[:space:]]* ]] && unit_safe "$abs" || die "workload path must not contain spaces, quotes, backslashes or \$: $abs"
  EXTRA_ARGS+=" --workload $abs"
done

# `%` starts a specifier in a unit file: double it.
unit="$(<"$TEMPLATE")"
unit="${unit//__PROJECT_PATH__/"${PROJECT_PATH//%/%%}"}"
unit="${unit//__PATH__/"${PATH//%/%%}"}"
unit="${unit//__EXTRA_ARGS__/"${EXTRA_ARGS//%/%%}"}"

if [[ "$PRINT" -eq 1 ]]; then printf '%s\n' "$unit"; exit 0; fi

systemctl --user status >/dev/null 2>&1 || die "systemd user session is not available (run as a normal user with a D-Bus session)."

PORT="$(tr -d '[:space:]' < "$PROJECT_PATH/.port" 2>/dev/null || true)"; PORT="${PORT:-6009}"
echo "Installing $SERVICE_NAME systemd user service"
echo "  project : $PROJECT_PATH"
echo "  service : $SERVICE_FILE"
echo "  port    : $PORT (from .port)"
if [[ "$PUBLIC" -eq 1 ]]; then echo "  listen  : every interface (--public; plain HTTP, trusted LAN only)"
else echo "  listen  : 127.0.0.1 only"; fi
command -v claude >/dev/null 2>&1 || echo "  WARNING : claude is not on PATH in this shell; Claude roles started from the cockpit will fail"
echo

mkdir -p "$SERVICE_DIR"
printf '%s\n' "$unit" > "$SERVICE_FILE"
chmod 600 "$SERVICE_FILE"

systemctl --user daemon-reload
systemctl --user enable "$SERVICE_NAME"
if loginctl enable-linger "$(whoami)" 2>/dev/null; then
  echo "  linger  : enabled (service will start at boot without login)"
else
  echo "  linger  : could not enable (may need: sudo loginctl enable-linger $(whoami))"
fi

if [[ "$START_NOW" -eq 1 ]]; then
  # restart, not start: a reinstall must pick up the new unit
  systemctl --user restart "$SERVICE_NAME"
  sleep 1
  echo
  if systemctl --user is-active --quiet "$SERVICE_NAME"; then
    echo "Service is running. Sign-in link (carries the token):"
    echo "  journalctl --user -u $SERVICE_NAME -n 20 --no-pager"
  else
    echo "Service did NOT stay up. If port $PORT is taken (a ./run.sh still open in a terminal?), stop that and run:"
    echo "  systemctl --user restart $SERVICE_NAME"
    echo "Log: journalctl --user -u $SERVICE_NAME -n 30 --no-pager"
  fi
else
  echo; echo "Service installed and enabled. Start it with: systemctl --user start $SERVICE_NAME"
fi
echo
echo "Useful commands:"
echo "  systemctl --user status  $SERVICE_NAME"
echo "  systemctl --user restart $SERVICE_NAME     # roles in tmux keep running"
echo "  journalctl --user -u $SERVICE_NAME -f"
