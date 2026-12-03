# How the team talks

This page explains how the roles of a workload, the runner and the cockpit pass work and
news to each other: which channels exist, what each one carries, where it is kept, and
what happens when a part of it fails. The commands themselves are in
[The task board](board.md) and [wrk commands](../reference/wrk-commands.md).

## The channels

| Channel | Carries | Kept in | Can it be lost? |
|---------|---------|---------|-----------------|
| **Message** (`SendMessage`, Claude's own tool) | The dispatch from the manager and the worker's `done` or `blocked` reply. It wakes an idle agent. | Nowhere in solWrk. | Yes: a peer that is gone, paused or stopped by an API error never replies. |
| **Ledger** (the board file) | The tasks and every change of them. The only authority on a task. | The workload's `board.file`. | No. Rows are only appended. |
| **Events** | What a role must hear about: a completion, a failure, a worker that went away. | `<state dir>/events/<board key>.jsonl` | No. An event stays until its reader acknowledges it. |
| **Wake hint** | One fixed line typed into an agent's pane: `[wrk] N unread events — run: wrk events`. No content. | Only that it was sent, in the events file. | Yes, and it does not matter: it is sent again. |
| **Activity file** | One word per hook of a Claude role (`prompt`, `tool`, `stop`, …) with the time and the role instance. | `<state dir>/activity/<workload>/<role>.jsonl` | Started afresh at each start of the role. |
| **tmux** | Which roles run, and as which instance. | Tags on each tmux session, and the pane's environment. | It can fail to answer; that is then "unknown", never "nothing runs". |

`<state dir>` is `~/.local/state/solwrk` unless `SOLWRK_STATE_DIR` or `XDG_STATE_HOME`
says otherwise.

The idea behind the split: a message is fast and can be lost, so nothing depends on it
alone. What must not be lost is written to a file first (the ledger, the events), and
the message or the hint only says "go and look".

A workload uses as much of this as it turns on:

| | Plain board | Fenced board (`board.fenced: true`) |
|--|-------------|--------------------------------------|
| Messages between agents | yes | yes |
| Ledger | any row sets any field, later rows win | every row is a checked operation |
| Events and wake hints | no | yes |
| A claim is tied to an attempt and a role instance | no | yes |
| A dead worker's task | stays `claimed` until someone notices | retired by `wrk reconcile` |
| An API error of a worker | one `[wrk failure] …` line typed to the manager | a `role_failed` event, then a wake hint |

The rest of this page is about the fenced board, where all channels work together. It
needs `activity_hooks: true`.

## One task from start to end

```
 manager (mgr)                 ledger + events                   worker
 ─────────────                 ───────────────                   ──────
 wrk claim t1 --for worker
   is the worker up? which instance?  (tmux)
   lock ─> fold ─> legal? ──> row: claim t1, attempt 1,
                              owner worker, instance 7c…
 SendMessage "t1 attempt 1: <title> | acceptance: …" ──────────> wakes
                                                                 does the work,
                                                                 writes the finding
                              row: complete t1, attempt 1 <───── wrk complete t1
                              event: completed, to mgr             --attempt 1 --result F
 wakes <──────────────────────────────────────────────────────── SendMessage "done t1 @ F"
 wrk status
   shows t1 done and the event; shown is read
```

Two things travel in parallel: the worker's reply (a message) and the `completed` event
(a file). When the reply arrives, the manager reads the board and the event is
acknowledged by being shown. When the reply is lost, the event stays unread, and after 30
seconds the runner types the wake hint into the manager's pane.

The same holds when things go wrong. A worker whose process dies sends nothing. The next
`wrk reconcile` pass sees that its pane is gone, retires the claim in the ledger, writes
the events `role_exited` and `recovery_required` for the manager, and types the hint.

## Who is who

Every start and restart of a role makes a new **instance**: a random id. The runner puts
it in two places:

- in the pane's environment, as `WRK_INSTANCE`, beside `WRK_FILE`, `WRK_WORKLOAD` and
  `WRK_ROLE`;
- on the tmux session, as the tag `@solwrk_instance`, beside `@solwrk_workload`,
  `@solwrk_role`, `@solwrk_name` and `@solwrk_file`.

A `wrk` command finds out who runs it from the environment:

| Where the command runs | It counts as |
|------------------------|--------------|
| the pane of a Claude role | that **role**, with its workload, role id and instance |
| the pane of a shell role, or any other terminal | the **operator**: you |
| the runner itself (`wrk reconcile`, `wrk restart`, `wrk down`) | the **system** |

Who wrote a row is part of the row (`actor`, `actor_workload`, `actor_role`,
`actor_instance`). A claim names the instance it was given to. Only a process with the
same `WRK_INSTANCE` can complete it, so a session from before a restart cannot record a
result for a task that was handed out again.

A role started by a `wrk` from before instances existed has none. `wrk claim` refuses to
give it a task; restart it once.

## The lock

Every read-then-write of a board happens under one lock, so that the check and the append
are one step. The lock is a kernel lock (`flock`, from util-linux) on a file that is never
removed:

```
<state dir>/locks/board-<board key>.lock     one per ledger file
<state dir>/locks/tmux-<socket>.lock         one per tmux socket: wrk up, restart, down
```

- The **board key** is a short hash of the ledger's real path. Two workloads that share a
  ledger, or reach it through a symlink, use the same lock and the same events file.
- The kernel releases the lock when its holder ends, however it ends. A lock is never
  left behind and never taken over by force, so there is nothing to clean up.
- A command waits at most 30 seconds for the lock, then ends with
  `cannot lock …: another writer held it for 30 s`.
- Without `flock` on `PATH` no board or lifecycle command runs. Writing without the lock
  is not offered.
- `wrk up`, `restart` and `down` run one at a time per tmux socket. Two `wrk up` at the
  same moment cannot both pass the name checks.

A plain board uses the same lock for `wrk task`. A file `<ledger>.lock` beside the ledger
is from an earlier version and is no longer used; you may delete it.

## A write to the ledger

Every command that changes a task goes the same way:

```
 1. what only the running team knows          is the owner up, which instance is it,
    (asked before the lock)                   is the result a file inside the root
 2. take the board's lock
 3. read the ledger and fold it               the fold reads the file and nothing else
 4. build the row, and ask the same rule      refused: nothing is written, exit status 3
    that the fold uses whether it is legal
 5. append the row as one full line
 6. fold again, and write the events          only those that are not in the events
    the accepted rows ask for                 file yet
 7. release the lock
```

Because step 4 and the fold use one rule, `wrk` never writes a row that the fold would
ignore. Because the fold reads only the file, every reader (a `wrk` command, the cockpit,
you with `wrk fold`) sees the same board.

The ledger is fenced from its `init` row on. Rows before it are the baseline and are
folded the old way. This is what the rows of one task look like:

```
{"id":"_wrk","op":"init","v":1,"ts":"…","front_field":"target"}
{"id":"t1","op":"create","title":"Read the logs","priority":1,"ts":"…","actor":"role","actor_workload":"demo","actor_role":"mgr","actor_instance":"e1…"}
{"id":"t1","op":"claim","attempt":1,"owner":"demo-worker","owner_workload":"demo","owner_role":"worker","instance":"7c…","by_workload":"demo","by_role":"mgr","ts":"…","actor":"role",…}
{"id":"t1","op":"complete","attempt":1,"instance":"7c…","result":"findings/t1-logs.md","ts":"…","actor":"role","actor_workload":"demo","actor_role":"worker","actor_instance":"7c…"}
```

The id `_wrk` belongs to the protocol row; no task may use it.

### What each operation is checked against

| Operation | Written by | Accepted when |
|-----------|------------|---------------|
| `create` | `wrk task` with a new id | The id is new. The row sets no field of the life cycle (`status`, `owner`, `attempt`, `result`, `instance`, `error`, …). The task starts `open`, attempt 0. |
| `edit` | `wrk task` with a known id | The row sets no field of the life cycle. The front of a `claimed` task cannot change. |
| `claim` | `wrk claim` | The task is `open`. The attempt is the last one plus 1. The owner is named with its instance. Every task in `depends_on` is `done`. No other task of the same front is `claimed`. The owner holds no other `claimed` task. Before the lock: the owner's pane is up, and a task that has a front is on the owner's front. |
| `complete`, `fail` | `wrk complete`, `wrk fail` | Written by a role. The task is `claimed`. The attempt is the current one. The writer is the owner, in the same instance as at the claim. `fail` names an error. For `complete --result`: the path is a file inside the workload's root. |
| `interrupt` | the runner only | The task is `claimed`, with this attempt and this instance. The task becomes `open` again when it carried `idempotent=true` and `max_attempts` above the attempt at the time of the claim; otherwise `blocked` with `interrupted: <reason>`. |
| `release` | `wrk release` | The task is `claimed`, with this attempt. It becomes `open`. |
| `cancel` | `wrk cancel` | The task is `open`, `claimed` or `blocked`. It becomes `dropped`. |
| `reopen` | `wrk reopen` | The task is `done`, `blocked` or `dropped`. It becomes `open`; owner, result and error are cleared. |

The reasons of an `interrupt` are `restart` and `down` (the runner stopped the role),
`exit_observed` (its pane is gone or its process ended), `instance_replaced` (the role
runs as another instance) and `no_server` (tmux has no server at all).

Three more rules:

- **A repeat is not an error.** The same command a second time (the same claim for the
  same owner, the same completion with the same result) writes nothing and prints
  `no change: …`. A command can therefore be run again after a timeout without harm.
- **A row that is not legal changes nothing at all.** It stays in the file and is reported
  as *ignored* with its line and the reason, whoever wrote it. `wrk` refuses before it
  writes such a row; a row appended by hand or by an old prompt is ignored when read.
- **A cut-off line cannot spoil the next one.** If a writer died in the middle of a line,
  the next append starts on a new line. The cut-off line is counted as malformed.

When the workload file and the ledger disagree:

| Workload file | Ledger | What happens |
|---------------|--------|--------------|
| `fenced: true` | no `init` row yet | `wrk task` still writes plain rows; they become the baseline. `wrk up`, `wrk restart` and `wrk board init` write the `init` row, and refuse while a task is `claimed`: a plain claim does not say which session holds it. |
| no `fenced` | has an `init` row | `wrk task` is refused: a plain row would be ignored. `wrk status` says what to add to the file. |

## Events

An event is a note for one reader: a role of a workload, or the operator. Events never
change a task. They exist so that news reaches its reader also when the message that
should have brought it was lost, or the reader was restarted in between.

The events file holds three kinds of line:

```
{"id":"3f9a1c0b7e21","ts":"…","type":"completed","to":{"workload":"demo","role":"mgr"},"src":"L14","task":"t1","attempt":1,"subject":{…},"detail":"findings/t1-logs.md"}
{"ack":"3f9a1c0b7e21","by":"demo-mgr","ts":"…"}
{"wake":"3f9a1c0b7e21","ok":true,"ts":"…"}
```

The id of an event is a hash of its type, its source and its reader. Writing the same
event twice is therefore impossible: the second write finds the id and does nothing.
That is what makes step 6 above safe. If a command dies between the ledger row and the
event, the next command or the next `wrk reconcile` pass derives the same event from the
ledger and writes it.

### Where an event comes from, and who reads it

"The dispatcher" is whoever ran `wrk claim` for the task: a manager role, or the operator
when a person claimed it.

| Event | Written when | Reader |
|-------|--------------|--------|
| `completed` | a `complete` row was accepted | the dispatcher |
| `task_failed` | a `fail` row was accepted | the dispatcher |
| `attempt_retired` | a `claimed` task was released or cancelled; or it was interrupted and opened again by itself | the owner, and the dispatcher unless it did this itself |
| `recovery_required` | a claim was interrupted and the task is `blocked` | the dispatcher |
| `role_exited` | the same, when the owner's process was seen gone (`exit_observed`, `instance_replaced`, `no_server`) | the dispatcher |
| `claim_no_activity` | the owner started no turn within 2 minutes of the claim | the dispatcher |
| `claim_stalled` | the owner's activity file shows nothing for 20 minutes | the dispatcher |
| `session_ended` | the owner's Claude session ended while its pane still lives | the dispatcher |
| `role_failed` | an API error ended a role's turn or paused its session | the role `mgr` of that workload; the operator when there is none, or when the manager itself failed |
| `ignored_row` | the ledger holds a row that was ignored | the operator |

The three `claim_…`/`session_ended` events come from the activity file of the owner's
instance. They only inform: the task is not changed. Each is written at most once per
claim. `role_failed` names the role and its instance, not a task: the hook that reports
it cannot know which claim was current, and the manager sees the board.

### Reading and acknowledging

- `wrk events` shows the unread events of whoever asks. In a role's pane these are the
  events for that role. Anywhere else it is every unread event of the board.
- `wrk status` and `wrk claim` show a role its events too.
- `completed` and `attempt_retired` ask for no decision: they are acknowledged by being
  shown to their reader.
- Every other event stays until `wrk events --ack ID …`. A role can acknowledge only its
  own events; the operator can acknowledge any.
- `wrk events --all` lists every event with its reader and whether it was read.
  `wrk events --operator` gives a person's view from inside a role's pane.
- Events survive a restart of their reader: the boot turn of the built-in manager runs
  `wrk events` before anything else on the board.

### The wake hint

An idle agent does not look at files. The runner wakes it by typing one line into its
pane and pressing Enter, which starts a turn like any prompt:

```
[wrk] 2 unread events — run: wrk events
```

- The line is always the same and holds no content. A hint that is lost, or lands in the
  middle of text someone types, loses nothing.
- It is typed **at once** for events that no reply of a peer would bring:
  `recovery_required`, `role_exited`, `role_failed`, `claim_no_activity`, `claim_stalled`
  and `session_ended`.
- For the others it is typed only when the event is still unread after 30 seconds. In the
  normal case the worker's own reply has woken the manager by then.
- While events stay unread the hint is repeated: after 1 minute, then 2, 4 and 8, then
  every 10 minutes.
- One hint goes to a role for all its unread events. It goes only to a Claude role that
  is up. The operator gets none: the cockpit's board panel and `wrk status` show the
  count.
- Hints are typed by `wrk reconcile` and, for `role_failed`, by the hook itself. Without
  a pane that runs `wrk reconcile --watch`, hints come only at the next `wrk up`,
  `restart` or `down`.

## Recovery

`wrk reconcile` is the only part that looks at the board on a timer. It is not an agent.
One pass can be stopped anywhere and run again.

```
 read tmux ──── did not answer ──> touch no claim
     │ ok, or no server at all
     v
 lock ─> fold ─> for each claimed task:
     │             owner's pane gone, ended, or another instance ──> append interrupt
     │             owner alive ──> check the deadlines ──> maybe one event
     │           write every event the ledger asks for and that is missing
 unlock
     v
 type the wake hints that are due
```

It runs:

- at the end of every `wrk up`, `wrk restart` and `wrk down`;
- two seconds after a role's Claude session ends (the `SessionEnd` hook starts it);
- once a minute in the pane of a shell role with `command: "exec wrk reconcile --watch"`.
  `wrk check` and `wrk up` say when a fenced workload has no such role.

The lifecycle commands do their part before they touch a process:

| Command | What it does to a claim of the role |
|---------|--------------------------------------|
| `wrk restart` | Retires it first (`restart`), then replaces the process. The old process can no longer complete it. |
| `wrk down` | Retires it first (`down`), then ends the session. |
| `wrk up` on a role that exited | Retires it (`exit_observed`), then starts a new instance. |

When the claim cannot be retired (the lock is busy, the ledger cannot be written), the
role is left as it is and the command says so.

`wrk restart ROLE --expect-instance ID` restarts only when the role still runs as that
instance. A manager that reacts to an old `role_failed` event names the instance from the
event, and so cannot kill the replacement that is already at work.

## When tmux does not answer

A read of tmux has three outcomes, and they are kept apart:

| Outcome | Meaning | What solWrk does |
|---------|---------|------------------|
| ok | The list is what runs now. | Acts on it. |
| no server | Nothing listens on the solWrk socket: nothing runs. | `wrk up` starts the server; `wrk reconcile` retires every claim (`no_server`). |
| failed | An error, or no answer in 15 seconds. Nothing is known. | Nothing is started, stopped or retired. `wrk up`, `restart` and `down` report every role as `failed`. `wrk claim` is refused. The cockpit keeps the last picture, so no role is shown as missing because of it. |

## When an agent stops on an API error

The hooks `StopFailure` and "Session paused" run `wrk role-failed` (see
[The workload file](../reference/workload-file.md#when-an-agent-stops-on-an-api-error)).
It always marks the role `API error` in its activity file. What the manager gets depends
on the board:

- **Plain board:** one `[wrk failure] …` line with the error, typed into the manager's
  pane. If the manager is not up, the news is lost.
- **Fenced board:** a `role_failed` event, then the wake hint. A manager that is down, or
  restarted, finds the event with `wrk events`.

## What the cockpit does with it

The cockpit only reads. It folds the ledger with the same code as `wrk status`, and counts
the unread events of the board. The last line of the board panel shows `fenced`, the
number of ignored rows with their lines, and `N unread events (wrk events)`. The role
badges (`working`, `idle`, `API error`) come from the activity files. See
[The task board](board.md#in-the-cockpit) and [The cockpit](cockpit.md).

## What is guaranteed

| Failure | Result |
|---------|--------|
| Two managers claim one task at the same moment | One claim is written; the other is refused. |
| A worker is restarted and its old session finishes the task | Refused: another instance. |
| A task was released and claimed again, and the first owner completes it | Refused: the attempt is not current. |
| A worker's process dies | The next reconcile pass retires the claim and tells the dispatcher. |
| A worker's reply is lost | The `completed` event stays unread; a hint follows after 30 seconds. |
| The manager is restarted | Its unread events are still there. |
| A `wrk` command is killed after the ledger row | The row stands; its event is written by the next command or pass. |
| A `wrk` command is killed while it holds the lock | The kernel releases the lock. |
| A row is appended by hand | It is ignored and reported, unless it is a legal operation. |
| tmux hangs | Nothing is changed until it answers. |

What is not guaranteed: that an agent acts on an event. The runner can keep an event and
offer it again; the decision is the agent's, by its prompt, or yours.

## Where it is in the code

| File | What |
|------|------|
| `shared/src/lock.ts` | The lock, the board key. |
| `shared/src/board.ts` | The append of one line, the plain fold, `wrk next`. |
| `shared/src/boardops.ts` | The fenced fold: the rule for each operation. It reads ledger text and nothing else. |
| `shared/src/events.ts` | The events file, the ids, which rows ask for which events. |
| `runner/src/fenced.ts` | The commands: who is calling, the checks before the lock, the append. |
| `runner/src/reconcile.ts` | The recovery pass, the deadlines, the wake hints. |
| `runner/src/ops.ts` | `up`, `restart`, `down`: instances, the socket lock, retiring claims. |
| `runner/src/failed.ts` | `wrk role-failed`: the API-error and session-end hooks. |
| `shared/src/activity.ts`, `runner/activity-hook.sh` | The activity hooks and their file. |
| `shared/src/tmux.ts` | The pane list and its three outcomes. |
| `runner/roles/mgr.fenced.md`, `worker.fenced.md` | What the built-in roles are told on a fenced board. |

Next: [The task board](board.md).
