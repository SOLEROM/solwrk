# demo — a two-agent test workload

Working directory of the `demo` workload (see `workload.yaml`): a manager (`demo-mgr`) and
one worker (`demo-worker`). The board `board/queue.jsonl` is fenced: the manager claims tasks with `wrk claim`, the
worker records its result with `wrk complete` (never edit the file by hand; a row that is
not a checked operation is ignored). The `recon` pane runs `wrk reconcile --watch`. The worker reads `sample/` and writes results to
`findings/`. The manager writes the closing `reports/summary.md`. Nothing here touches
anything outside this folder.
