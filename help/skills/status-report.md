# status-report: write a status report

## What it does

Writes one dated status report of a period: what was done, what is in progress and by whom, what is blocked and why, what needs you, and what is next. It changes nothing else.

## How it works

1. It runs `wrk status` and reads the ledger, the findings and the reports of the period.
2. It states only what the files say, each statement with its task id or file name, and says plainly when nothing changed.
3. It writes `status-YYYY-MM-DD.md` into the workload's reports folder, never over an older file, and shows the path. It asks first only when the workload has no `reports` state key.

"Since the last report" starts where the newest earlier report stopped reading the board. A short report is about five lines, also printed so you can copy them.

## Parameters

| Parameter | Meaning |
|-----------|---------|
| Workload folder, Workload file | Which workload is meant. A menu entry fills both in. |
| Period | Since the last report, today, 7 days, or everything. |
| Length | `full`: a page. `short`: about five lines. A menu entry uses the saved value. |
| Focus | A subject to look at first. |
| Write the report file | Off: the report is only shown, not written. |

## Where it is wired

| Place | How you start it |
|-------|------------------|
| Workload `⋯` menu | **Skills ▸ Status report…** spins it for that workload. |
| Command palette | **Status report…** (`team.statusReport`, no default key), for the workload that is shown. |
| Skills view | The card `status-report`: set the parameters, then **Spin**. |
| Terminal | `wrk skill status-report workload=<folder> length=short` |

The session is the tmux session `skill-status-report`, shown as the panel `skill · status-report` and
under **Other terminals**. The text the agent is told is `skills/status-report/SKILL.md`.

Back to [the list of skills](index.md).
