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

- A line that is not valid JSON, or has no `id`, is skipped and counted. `wrk status`
  shows how many were skipped; the cockpit also shows which lines. An empty line is not
  a row and is not counted.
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

`wrk task`, `wrk next` and `wrk fold` use the workload of the pane or of the current
folder. From another folder, name it with `--workload`, as a workload file or by name:

```
wrk task --workload demo t004 status=done result=findings/ingest-queue.md
wrk next --workload demo ingest
wrk fold --workload ~/projects/demo/workload.yaml
```

The option may stand anywhere after the command word, `--workload=demo` is the same, and
it wins over the pane and the folder. See
[wrk commands](../reference/wrk-commands.md#which-workload).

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
read-only and reloads when the file changes. The head of the panel shows the number of
tasks per status, always for the whole board.

### Sort, filter and search

Without a sort the tasks stand in the board's own order: by priority, then by status.

- **Sort.** Click a column head to sort by that column. Click it again to reverse the
  order, and a third time to go back to the board's own order. An arrow in the column head
  shows the direction. Ids sort as you read them (`T2` before `T10`), numbers as numbers,
  and `status` in the order of the board's `status_enum`. A task with nothing in that
  column is last in both directions. Tasks that are equal in the column keep the board's
  own order.
- **Filter by status.** The status counts in the head are buttons. Click one to show only
  the tasks with that status; several can be on at once. Click it again to turn it off.
- **Filter by front and by owner.** Two drop-down lists, each with the values the board
  holds now and the number of tasks for each. The front list is named after the board's
  `front_field` (`target` unless you set another). `(none)` stands for the tasks without a
  value. A list is left out when no task has that field.
- **Search.** The box looks in the id, the title and the `objective` of each task, without
  regard to upper and lower case. With several words, each one must be found. Esc empties
  the box.

Sort, filters and search work together. While a filter or the search holds tasks back, the
head says how many are shown, for example `12 of 40 tasks`. **Clear** takes away every
filter, the search and the sort in one click. When no task matches, the panel names what
is in force (`No task matches status open, owner wrk-db, search "logs".`) and offers
**Clear filters**.

The view stays as it is when the board changes: new and changed tasks are sorted and
filtered like the others. If the value of a filter is no longer on the board (the last task
of an owner was handed on), the filter stays on and stays visible, with a count of 0, until
you turn it off.

The view is remembered per workload in this browser, so it is still there after a reload
or after the panel was closed. Another browser, or the same cockpit under another address,
has its own.

The last line of the panel describes the ledger file:

```
ops/board/queue.jsonl · 23 rows folded to 6 tasks · 1 malformed row skipped (line 17) · updated 16:44:02
```

- **rows** are the lines of the file, without empty lines. **tasks** are what they fold to.
  Both are counted for the whole board; filters and the search do not change this line.
- The part about malformed rows appears only when there are some. The line numbers are
  those an editor shows, so line 17 is the 17th line of the file. The first five are
  listed; `…` stands for the rest.
- **updated** is the time the file was last changed, not the time the panel loaded it.
  The date is added when that was not today.
- A workload whose ledger was never written shows `no ledger file yet`.

The board settings are described in [The workload file](../reference/workload-file.md).
