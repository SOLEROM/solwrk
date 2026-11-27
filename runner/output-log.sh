#!/bin/sh
# The writer of a role's output log: `output-log.sh FILE MAX_BYTES`. tmux pipes the pane's
# output to it (`pipe-pane`, see shared/src/outputlog.ts); it appends to FILE and keeps the
# log inside MAX_BYTES.
#
# At the limit the newest output is kept: when FILE reaches half of MAX_BYTES it becomes
# FILE.1, in place of the FILE.1 from before, and a new FILE starts. FILE and FILE.1
# together never exceed MAX_BYTES. It ends when the pipe closes (the role was stopped or
# restarted, or logging was turned off for it).
umask 077
LC_ALL=C
export LC_ALL
file=$1
max=$2
[ -n "$file" ] || exit 0
case "$max" in '' | *[!0-9]*) exit 0 ;; esac
# 512 bytes are left free for the start line the runner adds to the file by itself.
cap=$((max / 2 - 512))
[ "$cap" -ge 1024 ] || cap=1024
nl='
'
while :; do
  : >> "$file" || exit 0
  size=$(wc -c < "$file") || exit 0
  room=$((cap - size))
  if [ "$room" -le 0 ]; then
    mv -f -- "$file" "$file.1" || : > "$file" || exit 0
    room=$cap
  fi
  # dd writes each read at once (nothing waits in a buffer) and never reads more than
  # bs * count bytes, which is at most `room`. Its report tells how many reads it made:
  # fewer than `count` means the pipe closed, or the file could not be written.
  bs=4096
  [ "$room" -ge "$bs" ] || bs=$room
  count=$((room / bs))
  stats=$(dd bs="$bs" count="$count" 2>&1 >> "$file")
  case "$stats" in *' records in'*) ;; *) exit 0 ;; esac
  reads=${stats%% records in*}
  reads=${reads##*"$nl"}
  whole=${reads%%+*}
  part=${reads##*+}
  case "$whole$part" in '' | *[!0-9]*) exit 0 ;; esac
  [ $((whole + part)) -ge "$count" ] || exit 0
done
