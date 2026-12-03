# groom-board: find what rots on the board

## What it does

Reads the board of one workload and reports what rots on it: claims held by a role that is not running or silent for long, blocked tasks whose dependencies are done, tasks that can never be picked, loops and unknown ids in `depends_on`, tasks without acceptance, likely duplicates and malformed rows.

## How it works

1. It reads the folded board (`wrk fold --workload <file>`), the ledger and `wrk status`.
2. It reports each thing with its task id and the exact `wrk task` command that corrects it, and shows what `wrk next` would hand out now, per front.
3. With **Append the fixes** off it stops there and never writes, also when asked in the session.
4. With it on, after one yes and a fresh read of the board, it appends only two kinds of row: the release of a stale claim, and the unblock of a task whose dependencies are done.

It never edits the ledger file, repairs a malformed row, drops a task or picks between duplicates. A claim whose owner is still up is released only when you name the task.

On a [fenced board](../guide/board.md#a-fenced-board) it only reports, also with **Append the fixes** on: a row that sets `status` or `owner` with `wrk task` is refused there. It names the command for you to run instead: `wrk reconcile <workload>` for the claim of a role that is gone, `wrk release <id> --why …` for a claim whose owner is up, `wrk reopen <id> --why …` and `wrk cancel <id> --why …`. Rows that the board reports as *ignored* are listed as findings, with the line and the reason.

## Parameters

| Parameter | Meaning |
|-----------|---------|
| Workload folder, Workload file | Which workload is meant. A menu entry fills both in. |
| Append the fixes | Off: the report only. On: it may append the correcting rows after your yes. |
| Stale after (hours) | How long a claim may be silent before it counts as stale. 24 unless you change it. |

## Where it is wired

| Place | How you start it |
|-------|------------------|
| Workload `⋯` menu | **Skills ▸ Groom the board…** spins it for that workload. |
| Command palette | **Groom the board…** (`team.groomBoard`, no default key), for the workload that is shown. |
| Skills view | The card `groom-board`: set the parameters, then **Spin**. |
| Terminal | `wrk skill groom-board workload=<folder> fix=true` |

The session is the tmux session `skill-groom-board`, shown as the panel `skill · groom-board` and
under **Other terminals**. The text the agent is told is `skills/groom-board/SKILL.md`.

Back to [the list of skills](index.md).
