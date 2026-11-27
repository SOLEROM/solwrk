# triage-findings: sort a team's findings

## What it does

Goes through the findings of one workload: groups the ones that say the same thing, lists what contradicts what, marks what is unfiled, and names the findings that ask for work that is not on the board. It is for a team without a scribe, or one whose scribe is behind. It never changes, moves or deletes a finding.

## How it works

1. It reads every finding, with the board and the reports, so it knows what is already known or already a task.
2. It reports in the terminal: duplicates, contradictions with both statements quoted, what is unfiled, what asks for work, and what a done task has settled.
3. With **Propose board tasks** on, it shows the tasks as a table and appends them with `wrk task --workload <file>` after a yes.
4. After another yes it writes one note, `triage-YYYY-MM-DD.md`, into the reports folder.

Without a `findings` state key it stops. Without `reports` the result stays in the terminal. Without a board it proposes no tasks.

## Parameters

| Parameter | Meaning |
|-----------|---------|
| Workload folder, Workload file | Which workload is meant. A menu entry fills both in. |
| Propose board tasks | On: it also proposes a task for each finding that asks for work. |
| Findings to report on | Everything, or only what is new since the last triage note. |

## Where it is wired

| Place | How you start it |
|-------|------------------|
| Workload `⋯` menu | **Skills ▸ Triage findings…** spins it for that workload. |
| Command palette | **Triage findings…** (`team.triageFindings`, no default key), for the workload that is shown. |
| Skills view | The card `triage-findings`: set the parameters, then **Spin**. |
| Terminal | `wrk skill triage-findings workload=<folder> tasks=true` |

The session is the tmux session `skill-triage-findings`, shown as the panel `skill · triage-findings` and
under **Other terminals**. The text the agent is told is `skills/triage-findings/SKILL.md`.

Back to [the list of skills](index.md).
