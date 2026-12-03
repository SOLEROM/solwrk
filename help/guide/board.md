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
- Several writers are safe: each line is appended whole, under the board's lock. The lock
  is a kernel lock on a file in solWrk's state folder, not a file beside the ledger; see
  [How the team talks](ipc.md#the-lock).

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

## A fenced board

On a plain board any row can set any field, so two managers can both claim one task, a
worker that was restarted can still mark an old task done, and a task whose worker died
stays `claimed` until someone notices. A fenced board closes these. Turn it on in the
workload file, together with the activity hooks it needs:

```yaml
activity_hooks: true
board:
  file: board/queue.jsonl
  fenced: true
```

The ledger is fenced from its `init` row on. `wrk up` writes that row for a board that has
no claimed task; `wrk board init` does it by hand. Tasks from before keep their status.
From then on a task changes state only through these commands, and the board checks each
one against the state the earlier rows left:

| Command | Who | From → to |
|---------|-----|-----------|
| `wrk task ID key=value …` | manager, you | creates the task as `open`, or edits its text. It never sets `status`, `owner` or `result`. |
| `wrk claim ID --for ROLE` | manager | `open` → `claimed`, for a role that is up now. `wrk claim --next [FRONT] --for ROLE` picks the task. Prints the attempt number and the message to send. |
| `wrk complete ID --attempt N [--result PATH]` | the owner | `claimed` → `done` |
| `wrk fail ID --attempt N --error TYPE [--detail TEXT]` | the owner | `claimed` → `blocked` |
| `wrk release ID --why TEXT` | manager, you | `claimed` → `open` |
| `wrk cancel ID --why TEXT` | manager, you | `open`, `claimed`, `blocked` → `dropped` |
| `wrk reopen ID --why TEXT` | manager, you | `done`, `blocked`, `dropped` → `open` |

What the board holds to:

- **One claim per task, per front and per worker.** Of two claims that arrive together,
  one is written.
- **An attempt number.** Every claim of a task has the next number; it is never used
  again. The worker gets it in the dispatch and gives it back in `wrk complete`. A
  completion for an older attempt is refused, also from the same worker.
- **A role instance.** Every start and restart of a role is a new instance. A claim names
  the instance it was given to, and a process from before a restart cannot complete it.
- **A row that does not fit changes nothing.** It stays in the file, and `wrk status` and
  the board panel report it as *ignored* with its line and the reason. That holds for a
  row appended by hand too.

`wrk claim` also checks what only the running team knows: the role must be up, and a task
that has a front goes only to a role of that front. `--for` takes a role id or an agent
name; `--for WORKLOAD:ROLE` names a role of another workload on the same board.
`wrk claim … --json` prints `{task, attempt, owner, changed, dispatch}` for a program.

The same command a second time changes nothing and prints `no change: …`, so a command
may be run again when its answer was lost.

A refused command ends with status 3 and says what to do next:

```
wrk: refused: t007 attempt 1: attempt 1 is not current (current=2)
  next: t007 is now claimed (attempt 2, owner wrk-api); stop work on attempt 1 and tell team:mgr
```

A result path must be a file inside the workload's root. A task may carry
`idempotent=true` and `max_attempts=N`: only then is it opened again by itself after an
interruption (see below); otherwise it becomes `blocked` and waits for a decision.

### Events

What a role must hear about is kept until it says it has heard: a completion, a failure, a
worker that went away. `wrk events` shows the unread events of whoever asks;
`wrk events --ack ID …` acknowledges them; `wrk status` shows a role its events too.
Outside a role's pane `wrk events` shows every unread event of the board. `wrk events --all`
lists the read ones too, each with its reader. Events survive a restart of the role they
are for. They are kept outside the project, in solWrk's state folder.

| Event | Meaning | Read by |
|-------|---------|---------|
| `completed` | a task is done | showing it |
| `attempt_retired` | a claim was taken back | showing it |
| `task_failed` | the owner could not finish; the task is blocked | `--ack` |
| `recovery_required` | a claim was interrupted and the task is blocked | `--ack` |
| `role_failed` | an API error ended a role's turn | `--ack` |
| `role_exited` | a role's process went away while it held a task | `--ack` |
| `claim_no_activity`, `claim_stalled`, `session_ended` | the owner has not started a turn 2 minutes after the claim, shows nothing for 20 minutes, or ended its session while its pane lives. The task is not changed. | `--ack` |
| `ignored_row` | a ledger row was ignored; for you, not for a role | `--ack` |

A line `[wrk] N unread events — run: wrk events` typed into an agent's pane is the runner's
hint that events wait. It is typed at once for events no peer reports (a failed or vanished
role, an interruption), and otherwise only when an event stays unread: a worker's own
reply is the normal wake-up. The hint is repeated with growing pauses until the events are
read.

Who gets which event, the timing of the hint and the files behind all this are described
in [How the team talks](ipc.md).

### Recovery

`wrk reconcile` is one pass over the board and the running roles:

- a claim whose owner is gone, exited, or runs as another instance is retired: the task
  becomes `blocked` with a `recovery_required` event, or `open` again when it is
  `idempotent` and has attempts left;
- unread events that are due are offered again;
- an event that a command wrote the ledger row for and then died is written.

It runs at the end of `wrk up`, `restart` and `down`, and a moment after a role's session
ends. Give a fenced workload a pane that repeats it once a minute:

```yaml
  - id: recon
    kind: shell
    command: "exec wrk reconcile --watch"
```

`wrk restart` and `wrk down` retire the claims of the roles they touch before they stop
them. When tmux does not answer, nothing is retired, started or stopped: an unknown state
is never taken for "nothing runs".

`wrk restart ROLE --expect-instance ID` restarts the role only if it still runs as that
instance (`wrk status --json` shows the instances). Use it when you act on an event that
names an instance.

## In the cockpit

**board** under a workload opens the folded board as a table. The columns are the
board's `columns`. Click a row to see every other field of the task. The panel is
read-only and reloads when the file changes. For a fenced board the line under the table
says so, and counts the ignored rows and the unread events. The head of the panel shows the number of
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
How the board, the events and the agents' messages work together is in
[How the team talks](ipc.md).
