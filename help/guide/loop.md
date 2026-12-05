# Running a team as a loop

A workload normally waits for you: the manager boots, reports, and asks for your go. With
a `loop:` block in the workload file the team runs with nobody at the terminals. `wrk loop`
gives one role (the manager, unless you name another) one more turn, again and again, until
a goal you wrote down is reached or a limit is hit. This is the pattern known as a Ralph
loop: run the agent again until the criterion is met.

## The smallest loop

```yaml
activity_hooks: true          # the loop reads from the hooks whether the team is idle
board:
  file: board/queue.jsonl
loop: {}                      # the manager, until no task is open or claimed
roles:
  - { id: mgr, prompt: prompts/mgr.md }
  - { id: worker, prompt: prompts/worker.md }
  - { id: loop, kind: shell, command: "exec wrk loop" }   # the loop starts with the team
```

`wrk up` starts the team and the `loop` pane with it. Without such a role, start the loop
yourself, from a terminal, a script or cron: `wrk loop <workload>`. It starts the team's
default roles if they are not up.

## What the loop does

Every few seconds it looks at the team:

1. **The loop role is not running**: it is started. Its boot turn is the turn.
2. **The loop role is paused at Claude's "Session paused" dialog, or its session ended**:
   it is restarted. Nothing is ever typed into a dialog.
3. **A role works, or shows a dialog**: the loop waits.
4. **The whole team has been idle for 15 seconds**: the goal is checked. A manager that
   waits for its worker is idle, but the worker is not, so no turn is given then.
5. **The goal is not reached**: one line is typed into the loop role's pane, and that
   wakes it like any prompt. This is one iteration.

The line begins with `[wrk loop]` and says why the goal is not reached:

```
[wrk loop] iteration 3 of 20: the goal is not reached yet (2 tasks open). This line is from the runner. Nobody is at this terminal and nobody will answer: do not wait for a human and do not ask one. Run `wrk status`, then go on with the work until the goal is reached. Decide open questions yourself and record why.
```

A start or a restart of the loop role (cases 1 and 2) counts as an iteration too.

## The goal

| The file has | The goal is reached when |
|--------------|--------------------------|
| a `board`, no `until` | no task is `open` or `claimed` |
| `until`, no `board` | the command ends with status 0 |
| both | no task is `open` or `claimed`, and then the command ends with status 0 |

`until` is a shell command, run in the workload's `root` while the team is idle, for
example `npm test`. It is not run while the board still has open or claimed tasks. When it
fails, the last line it printed goes into the next turn's line, so the agent sees
`` `npm test` exited 1: 2 failed ``. One run may take 15 minutes at most.

Blocked tasks: without `until`, a board with blocked tasks and none open or claimed ends
the loop with status 1, because a further turn cannot unblock them. With `until`, the
command decides, and the loop role gets more turns while it fails.

## How it ends

| Status | Meaning | The team |
|--------|---------|----------|
| 0 | The goal is reached. | Left up, or stopped with `on_done: down`. |
| 1 | The goal is not reached: `max_iterations` or `max_minutes` ran out, or only blocked tasks are left. | Left as it is, for you to look at. |
| 2 | Not started: no `loop:` block, or another `wrk loop` runs for this workload. | |

`wrk status` shows where the loop stands (`loop: running, iteration 3 of 20 (2 tasks
open)`), and `wrk status --json` has it under `loop`. The pane of a `loop` role keeps the
log and its exit status. With `on_done: down` that pane is the one role left: it shows
how the loop ended.

Stop a running loop with Ctrl-C in its pane or `wrk down <workload> loop`. The team goes
on as it is. A new `wrk loop` starts counting at 0; the board holds what was done.

## What a loop needs from the rest of the file

The loop only gives turns. Whether the team then runs without you is decided by the rest
of the workload file:

- **Prompts that do not wait.** The built-in manager prompt (`builtin:mgr`) and the demo's
  tell the manager to wait for the human before the first dispatch and to ask the human in
  several cases. The loop's line says nobody will answer, but it is one line against a
  whole prompt: give the loop role a prompt of your own that never waits for a human.
- **No permission dialogs.** A role that reaches for a tool outside its `tools` list stops
  and asks, and the loop waits for as long as the dialog shows. Use
  `disallowed_tools: [Agent, "mcp__*"]`, and give the roles the tools the work needs.
- **A fenced board and a `recon` role** when there are workers: a dead or silent worker is
  then reported to the manager by itself (see [The task board](board.md#a-fenced-board)).
- **Limits you mean.** `max_iterations` and `max_minutes` are what stops a loop whose goal
  cannot be reached.
- **The host setting for peer messages.** See `bestSuggestionModesCld.md` in the solWrk
  folder: without it a message between agents can wait for a human.

## A fresh context each iteration

By default the loop role is one session: it keeps its context from turn to turn, and
Claude compacts it when it fills. With `fresh_context: true` the role is restarted before
each turn, so every iteration starts empty and reads the state from the board and the
files. The restart retires a claim the loop role itself holds; the claims of other roles
are not touched. The role's boot turn runs first, then the loop's line is typed.

## Limits

- The loop feeds one role. A team without a manager can name any Claude role.
- A role that sits at a permission dialog is not answered and not restarted; the loop
  waits until `max_minutes`.
- The line is typed into a terminal. If you type there at the same moment, it lands in
  your text.
- The counter is per run of `wrk loop`, not per workload.

Every key is listed in [The workload file](../reference/workload-file.md#loop).
