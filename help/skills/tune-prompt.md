# tune-prompt: improve one role's prompt

## What it does

Improves the prompt, and when the evidence points there the boot turn, of one Claude role. It works from what the role did, not from taste, and proposes the smallest change.

## How it works

1. It reads the role's prompt and boot turn, its rows on the board, and its findings and reports. With `output_log` on it asks to read the role's output log.
2. It names each place where the agent went off a rule, or where the prompt gave it no rule. "No change" is a proper result.
3. It shows the change as a diff and waits for your yes.
4. It writes the prompt, keeping a dated `.bak` copy of the old one, and runs `wrk check`.

A role on a `builtin:` prompt gets its own copy in the workload's `prompts/` first, since the role library is shared. The running agent keeps the old prompt until you restart the role.

## Parameters

| Parameter | Meaning |
|-----------|---------|
| Workload folder, Workload file | Which workload is meant. A menu entry fills both in. |
| Role id | The role, as the workload file writes it. Empty: it lists the Claude roles and asks. |
| What goes wrong | What you saw, in your words. Empty: it asks, or looks for trouble itself. |
| Keep the old prompt | On: a dated `.bak` copy before the first edit. |

## Where it is wired

| Place | How you start it |
|-------|------------------|
| Workload `⋯` menu | **Skills ▸ Tune a prompt…** spins it for that workload. |
| Command palette | **Tune a prompt…** (`team.tunePrompt`, no default key), for the workload that is shown. |
| Role menu | **Tune this role's prompt…** on a Claude role, with the role filled in. For one front of a worker role the id is the role's own, since its fronts share one prompt. |
| Skills view | The card `tune-prompt`: set the parameters, then **Spin**. |
| Terminal | `wrk skill tune-prompt workload=<folder> role=<id>` |

The session is the tmux session `skill-tune-prompt`, shown as the panel `skill · tune-prompt` and
under **Other terminals**. The text the agent is told is `skills/tune-prompt/SKILL.md`.

Back to [the list of skills](index.md).
