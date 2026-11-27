# review-workload: review a workload

## What it does

Reviews one workload beyond what `wrk check` refuses: prompts and boot turns, tools and limits, the board and its ledger, agent names, the start set and the layouts. It is read-only: it edits nothing and writes no file.

## How it works

1. It runs `wrk check`. If that fails, the message is the first finding and the review goes on with what can be read.
2. It reads the workload file, every prompt and boot turn, the ledger, and the agent names of the other workloads in `wrk ls`.
3. It lists its findings in the terminal, ordered by severity: breaks, probably not meant, to know, and (with **Also matters of taste**) taste. Each has the file, the line, the reason and the exact change.

You make the changes yourself, in Config › Workloads or an editor.

## Parameters

| Parameter | Meaning |
|-----------|---------|
| Workload folder, Workload file | Which workload is meant. A menu entry fills both in. |
| Focus | Everything, or only prompts, the board, or limits and security. |
| Also matters of taste | On: the list also holds what is a matter of style. |

## Where it is wired

| Place | How you start it |
|-------|------------------|
| Workload `⋯` menu | **Skills ▸ Review workload…** spins it for that workload. |
| Command palette | **Review workload…** (`team.reviewWorkload`, no default key), for the workload that is shown. |
| Skills view | The card `review-workload`: set the parameters, then **Spin**. |
| Terminal | `wrk skill review-workload workload=<folder>` |

The session is the tmux session `skill-review-workload`, shown as the panel `skill · review-workload` and
under **Other terminals**. The text the agent is told is `skills/review-workload/SKILL.md`.

Back to [the list of skills](index.md).
