# add-role: add a role to a team

## What it does

Adds exactly one role to a workload that exists: a scribe, a read-only explainer, a shell with a command, a second kind of worker, or a new worker role with fronts. It covers what **Add a front** cannot. It starts nothing.

## How it works

1. It reads the workload file, its prompts and the role library, and runs `wrk check`.
2. It asks one question at a time: what the role is for, its kind, id, tools, fronts, and whether it starts by default.
3. It shows the exact YAML and the files it will write, and waits for your yes.
4. It adds the entry to `roles` with a small edit (comments and order are kept), writes the prompt file, and runs `wrk check` again.

The new role runs after you start it; running roles are not touched.

## Parameters

| Parameter | Meaning |
|-----------|---------|
| Workload folder, Workload file | Which workload is meant. A menu entry fills both in. |
| Kind of role | A first idea: scribe, explainer, worker, worker with fronts, other agent, shell, or decide in the interview. |
| Role id | The id of the new role. Empty: settled in the interview. |
| Write a role prompt | On: a prompt file for the role. Off: a built-in prompt. |

## Where it is wired

| Place | How you start it |
|-------|------------------|
| Workload `⋯` menu | **Skills ▸ Add a role…** spins it for that workload. |
| Command palette | **Add a role…** (`team.addRole`, no default key), for the workload that is shown. |
| Skills view | The card `add-role`: set the parameters, then **Spin**. |
| Terminal | `wrk skill add-role workload=<folder>` |

The session is the tmux session `skill-add-role`, shown as the panel `skill · add-role` and
under **Other terminals**. The text the agent is told is `skills/add-role/SKILL.md`.

Back to [the list of skills](index.md).
