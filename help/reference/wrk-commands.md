# wrk commands

```
wrk ls                               workload files under this directory, and known ones
wrk up      [workload] [roles…]      start missing roles (the default set if none named)
wrk down    [workload] [roles…]      stop the named roles, or the whole workload
wrk restart [workload] roles…        start roles again in place
wrk up|restart|down [workload] --all the whole team: start every role that is not running,
                                     start again or stop every role that has a session
wrk attach  [workload] role          attach this terminal to a role (detach: Ctrl-b d)
wrk status  [workload]               the folded board, and each role: up / exited / missing
wrk task ID key=value …              append a row to the board ledger
wrk next [front]                     the top open task whose dependencies are done
wrk fold                             the folded board as JSON
wrk task|next|fold --workload W …    the same on workload W (a file or a name), from any folder
wrk board init                       fence the ledger of a workload with board.fenced: true
wrk claim TASK --for ROLE [--why T]  give a task to a role that is up; prints the attempt and what to send
wrk claim --next [FRONT] --for ROLE  the same for the top open task that can be claimed
wrk complete TASK --attempt N [--result PATH]         the owner: the task is done
wrk fail TASK --attempt N --error TYPE [--detail T]   the owner: it cannot be done
wrk release|cancel|reopen TASK --why T [--attempt N]  take a claim back, drop a task, open it again
wrk events [--all] [--ack ID …]      the events you have not acknowledged
wrk reconcile [workload] [--watch] [--interval S]     the recovery pass of a fenced board
wrk status  [workload] --json        board, roles and unread events as JSON
wrk loop    [workload]               run a workload with a loop: block until its goal is reached
wrk logs    [workload] [roles…]      the output logs of the roles: file, size, written now or not
wrk logs    [workload] --delete [roles…]   delete those logs (all of the workload if no role is named)
wrk check   [workload]               validate a workload file and print what it expands to
wrk forget  [workload]               take a workload off the menu (the file stays)
wrk add     FILE                     put a workload file on the menu without starting it
wrk skill                            the skills in the solWrk folder
wrk skill NAME [key=value …]         spin a skill: one Claude session in tmux
wrk skill NAME --stop                end that session
wrk help
```

## Which workload

`[workload]` is a path to a workload file, or the name of a workload. Without it, `wrk`
uses, in this order:

1. `$WRK_FILE`. It is set inside every pane, so an agent runs `wrk status` with no argument.
2. The `workload.yaml` found from the current directory upward.
3. The only known workload, if there is exactly one.

A name is looked up in the local file and in the known list. The known list holds every
workload file you have started with `wrk up` or added, until you remove it with
`wrk forget` or in the cockpit.

`wrk task`, `wrk next` and `wrk fold` have no `[workload]` argument: their arguments are
the task id, the `key=value` pairs and the front. Inside a pane or inside the project
folder they need none. From anywhere else, name the workload with the option `--workload`:

```
wrk task --workload <name or file> ID key=value …
wrk next --workload <name or file> [front]
wrk fold --workload <name or file>
```

The value is a path to a workload file or the name of a workload, looked up as `[workload]`
is. The option wins over `$WRK_FILE` and the current directory. It may stand anywhere after
the command word, and `--workload=<name or file>` is the same. With the option, the
workload is never guessed: a name that is not found is an error. A skill needs this form,
because it starts outside the workload folder and a tool pattern such as
`Bash(wrk task *)` cannot carry a `cd`. These three commands take the option, and so do the commands of a fenced board.

## Notes on each command

| Command | Notes |
|---------|-------|
| `ls` | Searches four folder levels down for `workload.yaml` and `*.workload.yaml`, and adds the known list. Prints the name, how many roles are up, and the file. |
| `up` | Starts only what is missing. One lifecycle command runs at a time per tmux socket. When tmux does not answer, every role is `failed` and nothing is changed. A workload name that already runs from another file is `refused`. For a workload with `board.fenced: true` it first fences the ledger, and refuses to start while a legacy task is `claimed`. Adds the file to the known list. With `output_log: true` it ends with `output log: ON` and the folder of the logs. An agent whose name already runs in another workload is `refused` and the command ends with status 1; set a different `name_prefix` in one of the two files. |
| `down` | With no role named, stops every role of the workload. On a fenced board the claims of the stopped roles are retired first. Output logs stay on disk. |
| `restart` | Needs at least one role, or `--all`. On a fenced board the role's claim is retired first, so the old process cannot complete it. A role that is named and not running is started. The same name check as `up` applies. |
| `--all` | For `up`, `restart` and `down`, in place of role names. `up --all` starts every role that is not running, also outside the default set. `restart --all` and `down --all` take every role that has a session, running or exited; `restart --all` does not start a role that was not running. Only the roles that were touched are listed. The cockpit's **Start all**, **Restart all** and **Stop all** run these. |
| `--json` | For `up`, `restart` and `down`: the roles are done one at a time and the output is one JSON line per role as it is done, `{"role","action","ok","detail"?}`, after a first line `{"total":N}`. For programs; the cockpit uses it. |
| `logs` | For a workload with `output_log: true` (see [The workload file](workload-file.md)): says whether the option is on and its limit, then one line per role with the size and the path of its log, and `(being written)` while the role is logged. Read a log with `less -R <file>`, and `<file>.1` for the older part. With `--delete` the logs of the named roles, or of every role, are removed; the log of a role that is being logged is emptied and goes on. Logs of a workload that has the option off again are listed and deleted the same way. |
| `attach` | A plain tmux attach. It fails with a hint if the role is not running. |
| `check` | Prints every role with its kind, agent name and tools. Roles outside the default set are marked. |
| `add` | Checks the file first. The workload then shows in the cockpit's menu, not running. |
| `skill` | Without a name, lists the skills with their parameters and defaults. With a name, starts the session `skill-<name>`; values not given come from `~/.config/solwrk/skills.yaml`, then from the skill's defaults. A skill that is running is left alone. See [The Skills view](../guide/skills-view.md). |
| `task` | See [The task board](../guide/board.md). |
| `next`, `fold` | `next` prints the id, the front and the title of one task, separated by tabs, or nothing. `fold` prints every task as JSON. See [The task board](../guide/board.md). |
| `board init`, `claim`, `complete`, `fail`, `release`, `cancel`, `reopen`, `events` | The commands of a fenced board, see [The task board](../guide/board.md#a-fenced-board). `complete` and `fail` are run in the owner's pane: the role and its instance come from the pane's environment (`WRK_ROLE`, `WRK_INSTANCE`), the attempt from `--attempt`. `--for` takes a role id or an agent name, or `WORKLOAD:ROLE` for a role of another workload on the same board. `events --operator` gives a person's view from inside a role's pane. They take `--workload` like `task`. |
| `reconcile` | One recovery pass; prints what it did. `--watch` repeats it every `--interval` seconds (60) until it is stopped: the command of the `recon` role. On a board that is not fenced it does nothing. |
| `loop` | For a workload file with a `loop:` block. Starts the team's default roles, then gives the loop role one more turn while the goal is not reached and the whole team is idle. Ends by itself: 0 when the goal is reached, 1 when the iterations or the minutes ran out or only blocked tasks are left, 2 when the file has no `loop:` block or another `wrk loop` runs for the workload. `wrk status` shows where it stands. See [Running a team as a loop](../guide/loop.md). |
| `status --json` | The board (`tasks`, `ignored`, `next` per front), the roles with `runtime` and `instance`, and the unread events. |
| `restart --expect-instance ID` | Restarts the one named role only if it still runs as that instance (`wrk status --json`, or the event that asks for the restart). Otherwise the role is `refused` and left alone. |
| `--workload` | For `task`, `next`, `fold` and the commands of a fenced board: the workload as a file or a name, see [Which workload](#which-workload). `--workload needs a value …` means the value is missing, `no workload "x": …` that no file and no known workload has that name, and `workload x declares no board` that the workload has no `board` key. Each ends with status 2 and writes nothing. |

## Exit codes

| Code | Meaning |
|------|---------|
| 0 | Done. |
| 1 | A role could not be started or stopped, or an unexpected error. `wrk loop`: the goal was not reached. |
| 2 | Wrong usage, a mistake in the workload file, an unknown role, or a refused board row. |
| 3 | A command of a fenced board was refused: nothing was written. The line `next:` says what to do. |

Roles, states and what start and stop do are described in
[Workloads and roles](../guide/workloads.md).
