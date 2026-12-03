#!/bin/sh
# Claude hook of a solWrk role: append one line, "a time and one word", to the role's
# activity file. Called as `activity-hook.sh <word>` (see shared/src/activity.ts).
#
# It must never get in Claude's way: it does not read stdin (so it never sees a prompt or a
# tool payload), prints nothing (hook output can enter Claude's context), and always exits 0.
case "$1" in
  start|prompt|tool|ask|stop|idle|end) ;;
  *) exit 0 ;;
esac
[ -n "$SOLWRK_ACTIVITY_FILE" ] || exit 0
# The role instance (a UUID the runner made) says which start of the role the line is from.
case "$WRK_INSTANCE" in
  ''|*[!A-Za-z0-9-]*) printf '{"ts":%s,"e":"%s"}\n' "$(date +%s)" "$1" >> "$SOLWRK_ACTIVITY_FILE" 2>/dev/null ;;
  *) printf '{"ts":%s,"e":"%s","i":"%s"}\n' "$(date +%s)" "$1" "$WRK_INSTANCE" >> "$SOLWRK_ACTIVITY_FILE" 2>/dev/null ;;
esac
exit 0
