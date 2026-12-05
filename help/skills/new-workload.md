# new-workload: make a new team

## What it does

Interviews you about what a team should achieve and how you see it, then writes a checked `workload.yaml`, the role prompts and a short README into a new folder. It starts nothing.

## How it works

1. It reads the manual pages on the workload file, prompts and the board, and the role library.
2. It asks one question at a time: the objective, the work, the shape of the team, the board, the state folders, the limits and the name.
3. It shows a summary and waits for your yes.
4. It writes the files, checks them with `wrk check`, and puts the workload in the menu with `wrk add`.

Then you edit the result in Config › Workloads and start it from the Workloads menu.

## Parameters

| Parameter | Meaning |
|-----------|---------|
| Workload name | The id and folder name. Empty: settled in the interview. |
| Objective | What the team is for. Empty: it asks. |
| Team shape | Manager and workers, one agent, shells only, or decide in the interview. |
| Interview depth | `quick`, `standard` or `deep`. |
| Write role prompts | On: a prompt file per role. Off: the built-in prompts. |
| Save in | The folder that gets the new workload's folder. |

## Where it is wired

| Place | How you start it |
|-------|------------------|
| Workload menu, palette | None: it works on no workload that exists. |
| The New workload dialog | Under **Start from**, choose **An interview with Claude**, then **Start the interview**. The folder of the dialog becomes **Save in**, the name (it may be empty) **Workload name**; the other parameters take their saved values. |
| Skills view | The card `new-workload`: set the parameters, then **Spin**. |
| Terminal | `wrk skill new-workload name=docs depth=quick` |

The session starts in the **Save in** folder when that is set and exists, otherwise in
the folder for new workloads. So the agent stands where the workload is saved.

The session is the tmux session `skill-new-workload`, shown as the panel `skill · new-workload` and
under **Other terminals**. The text the agent is told is `skills/new-workload/SKILL.md`.

Back to [the list of skills](index.md).
