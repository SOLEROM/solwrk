# plan-board: turn an objective into tasks

## What it does

Turns an objective into tasks on the board of a workload that exists. It is the step before the first `wrk up`, and it also adds the tasks of a new goal to a board that has rows. It edits no file and changes no task that exists.

## How it works

1. It reads the workload file (the board's fields, the roles and their fronts), the board, and the project in the workload's root.
2. With depth `standard` it asks a few questions about the objective first.
3. It shows the tasks as a table (id, front, priority, title, depends_on, acceptance) and the order in which `wrk next` would hand them out.
4. After your yes it appends one row per task with `wrk task --workload <file>`, in dependency order, then shows the board.

A wrong task is corrected by a later row, never undone. A workload without `board` gets the block to add, and nothing else.

On a [fenced board](../guide/board.md#a-fenced-board) nothing changes for planning: `wrk task` creates each task as `open`. A task that may be started again by itself after an interruption gets `idempotent=true max_attempts=<n>`; without them it becomes `blocked` and waits for a decision.

## Parameters

| Parameter | Meaning |
|-----------|---------|
| Workload folder, Workload file | Which workload is meant. A menu entry fills both in. |
| Objective | What the tasks are for. Empty: it asks. |
| Plan or notes to start from | A file inside the workload's root to draw tasks from first. |
| Most tasks | The upper limit, 12 unless you change it. |
| Questions | `quick`: propose at once. `standard`: a few questions first. |

## Where it is wired

| Place | How you start it |
|-------|------------------|
| Workload `⋯` menu | **Skills ▸ Plan the board…** spins it for that workload. |
| Command palette | **Plan the board…** (`team.planBoard`, no default key), for the workload that is shown. |
| Skills view | The card `plan-board`: set the parameters, then **Spin**. |
| Terminal | `wrk skill plan-board workload=<folder> objective="…"` |

The session is the tmux session `skill-plan-board`, shown as the panel `skill · plan-board` and
under **Other terminals**. The text the agent is told is `skills/plan-board/SKILL.md`.

Back to [the list of skills](index.md).
