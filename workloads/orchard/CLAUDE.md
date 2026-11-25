# orchard — demo workload project

This folder is the working directory of the `orchard` demo workload (see `workload.yaml`).
Agents here coordinate with the native SendMessage tool; `mgr` owns
`ops/board/queue.jsonl` (use the `wrk` command, never edit the file by hand), workers
write raw findings to `ops/findings/`, `scribe` is the only writer of `diary/`, and `ask`
is read-only. The "Orchard platform" is imaginary: there is no real system to probe.
