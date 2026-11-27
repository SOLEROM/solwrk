# handoff: write a handoff note before a stop

## What it does

Writes a handoff note for the Claude roles of one workload, before `wrk down` or after a role has exited. A stopped role loses its conversation; the note is what its next session reads first. It stops and starts nothing and changes no board row.

## How it works

1. For each role it gathers, from files only: its rows on the board, the findings and reports it wrote, and, after your approval, the end of its output log.
2. It shows what it found and waits for your yes.
3. It writes one note for the team, `handoff-YYYY-MM-DD.md`, into the reports folder: a team part, then a section per role with what it held, what is half done, what is blocked, what to read first and what not to redo.

It cannot see a conversation and says per role how much it could see. For a role that is still up it gives you a line to type, so that the role writes its own handoff. Claims stay claimed; `groom-board` releases them later.

## Parameters

| Parameter | Meaning |
|-----------|---------|
| Workload folder, Workload file | Which workload is meant. A menu entry fills both in. |
| Roles | Role ids or agent names. Empty: every Claude role that is up or exited. |
| Length | `short`: a page for the team. `full`: more per role. |
| Read the output logs | Off: it stays away from the logs. |

## Where it is wired

| Place | How you start it |
|-------|------------------|
| Workload `⋯` menu | **Skills ▸ Handoff note…** spins it for that workload. |
| Command palette | **Handoff note…** (`team.handoff`, no default key), for the workload that is shown. |
| Skills view | The card `handoff`: set the parameters, then **Spin**. |
| Terminal | `wrk skill handoff workload=<folder>` |

The session is the tmux session `skill-handoff`, shown as the panel `skill · handoff` and
under **Other terminals**. The text the agent is told is `skills/handoff/SKILL.md`.

Back to [the list of skills](index.md).
