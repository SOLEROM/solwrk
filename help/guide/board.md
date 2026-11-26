# The task board

The board is the team's task list. It is optional: a workload without a `board` key has
none.

## The ledger

The board is one file of JSON lines, for example `ops/board/queue.jsonl`. Nothing in it
is ever changed or deleted. Every change is a new line:

```
{"id":"t001","ts":"…","title":"Read the gateway logs","status":"open","priority":1}
{"id":"t001","ts":"…","status":"claimed","owner":"wrk-gateway"}
{"id":"t001","ts":"…","status":"done","result":"findings/gateway-logs.md"}
```

## The fold

The current state of the board is the **fold** of the ledger: lines with the same `id`
are merged in order, and a later line wins. The three lines above fold to one task
`t001` that is `done`, with its title, owner and result.

- A line that is not valid JSON is skipped and counted. The cockpit and `wrk status`
  show how many were skipped.
- Several writers are safe: each line is appended whole, under a lock.

## Commands

```
wrk task t004 title="Check the ingest queue" status=open priority=2 target=ingest
wrk task t004 status=claimed owner=wrk-ingest
wrk task t004 status=done result=findings/ingest-queue.md
wrk next              # the top task that is ready
wrk next ingest       # the same, for one front
wrk status            # the folded board as a table, and the roles
wrk fold              # the folded board as JSON
```

`wrk task ID key=value …` appends one line. It adds `ts` itself.

- A value that is JSON stays JSON: `priority=2` is a number, and
  `depends_on='["t001","t002"]'` is a list. Anything else is text.
- A `status` that is not in `status_enum` is refused.
- A key that is not in `fields` gives a warning, and the line is still written.

## How the next task is picked

`wrk next` returns the task that is:

1. `open`;
2. with every id in its `depends_on` already `done`;
3. for the given front, if you named one (the board's `front_field` is compared);
4. of the lowest `priority` number. A task with no priority counts as 99.

It prints the id, the front and the title, separated by tabs. It prints nothing when no
task is ready.

## In the cockpit

**board** under a workload opens the folded board as a table. The columns are the
board's `columns`. Click a row to see every other field of the task. The panel is
read-only and reloads when the file changes.

The board settings are described in [The workload file](../reference/workload-file.md).
