# demo — a two-agent test workload

Working directory of the `demo` workload (see `workload.yaml`): a manager (`demo-mgr`) and
one worker (`demo-worker`). The manager owns `board/queue.jsonl` through the `wrk` command
(never edit the file by hand). The worker reads `sample/` and writes results to
`findings/`. The manager writes the closing `reports/summary.md`. Nothing here touches
anything outside this folder.
