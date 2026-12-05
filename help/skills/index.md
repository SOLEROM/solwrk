# Skills

A skill is a guided job for one Claude agent: a text that tells the agent what to do, and
a few parameters. Ten skills ship with solWrk. This part of the manual has one short page
per skill: what it does, how it works, and where in the cockpit it is wired.

How the Skills view itself works, and how to write a skill of your own, is in
[The Skills view](../guide/skills-view.md).

## The skills

In the order of a team's life:

| Skill | What it does | Writes | Menu entry |
|-------|--------------|--------|------------|
| [new-workload](new-workload.md) | Interviews you, then writes a new workload. | A new workload folder. | None. The New workload dialog offers it as **An interview with Claude**. |
| [add-role](add-role.md) | Adds one role to a team that exists. | The workload file and a prompt file. | **Add a role…** |
| [plan-board](plan-board.md) | Turns an objective into tasks on the board. | Board rows. | **Plan the board…** |
| [review-workload](review-workload.md) | Lists what to change in a workload, by severity. | Nothing. | **Review workload…** |
| [tune-prompt](tune-prompt.md) | Improves one role's prompt from what the role did. | The prompt file and a backup. | **Tune a prompt…**, and on a role |
| [why-stuck](why-stuck.md) | Explains a role that exited, hangs or keeps asking. | Nothing. | **Why stuck…**, and on a role |
| [groom-board](groom-board.md) | Reports what rots on the board. | Board rows, only with **Append the fixes** on. | **Groom the board…** |
| [triage-findings](triage-findings.md) | Groups, compares and sorts the findings. | A triage note, and board rows if asked. | **Triage findings…** |
| [status-report](status-report.md) | Writes a dated status report of a period. | One report file. | **Status report…** |
| [handoff](handoff.md) | Writes a handoff note for the roles before a stop. | One note file. | **Handoff note…** |

No skill starts, restarts or stops a role, and none sends a message to an agent. A skill
that writes asks for your yes first; the one exception is `status-report`, which writes
its one new file into the reports folder without a question. A skill that writes to the
board appends rows; none edits or deletes a line of the ledger.

## Where a skill is started

A skill is started from one of these places. They all do the same thing: start one Claude
session in tmux, named `skill-<id>`, and open it as a terminal panel. `new-workload` works
on no workload that exists, so it has no menu entry; the New workload dialog starts it.

| Place | What it does |
|-------|--------------|
| **Skills** in the left menu | The card of the skill: set every parameter, then **Spin**. |
| The New workload dialog, **Start from** | **An interview with Claude** spins `new-workload` with the dialog's folder and name, in a session that starts in that folder. |
| The `⋯` menu of a workload, **Skills ▸** | One entry per skill that works on a workload. It spins the skill with that workload's folder and file filled in; the other parameters take their saved values. |
| The menu of a role | **Tune this role's prompt…** (Claude roles) and **Why is this role stuck…** (any role): the same two skills, with the role filled in as well. |
| The command palette (**Ctrl+Shift+K**) | A command with the name of each menu entry, for the workload that is shown. None has a default key; give it one in Config › Keyboard shortcuts. |
| A terminal | `wrk skill <id> key=value …`, see [wrk commands](../reference/wrk-commands.md). |

A skill has one session. If it runs already, a menu entry opens its terminal and says so
instead of starting a second one: stop it in the Skills view first.

## How the wiring is built

For someone who changes or adds a skill:

| Part | Where |
|------|-------|
| The skill: parameters, allowed tools, and what the agent is told | `skills/<id>/SKILL.md` |
| Reading and checking a `SKILL.md`, and the command a session is started with | `shared/src/skills.ts` |
| The menu entries, their order, the palette commands and the two role entries | the list `WORKLOAD_SKILLS` and `ROLE_SKILLS` in `shared/src/skillstart.ts` |
| Starting from a menu: spin, or open the session that runs | `frontend/src/skillstart.ts` |
| The HTTP routes `/api/skills/*` | `backend/src/skills.ts`, see [the API](../reference/api.md) |

A new skill shows in the Skills view as soon as its folder exists. It gets a menu entry
and a palette command by one more entry in `WORKLOAD_SKILLS`, if it takes the workload as
the parameters `workload` (a path) and `file`.

## What a skill may touch

A skill's agent edits only the folder it starts in and a folder given as a `path`
parameter: for the nine workload skills, the workload's folder. It may read the manual,
the role library and its own skill folder. The `tools` list in its `SKILL.md` is approved
in advance; anything else asks you in the terminal. Reading an output log or a role's live
screen always asks.
