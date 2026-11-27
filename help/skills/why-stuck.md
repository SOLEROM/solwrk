# why-stuck: explain a role that is stuck

## What it does

Explains one role that does not do what it should: it exited, will not start, hangs, keeps asking for permission, idles while the board has open tasks, or works on the wrong thing. It changes nothing.

## How it works

1. It runs `wrk status` and `wrk check`, and reads the workload file, the prompts and the board.
2. For more evidence it asks you each time: the role's output log, its activity file, or its live screen (`tmux capture-pane`). It never sends keys to a role.
3. It answers with the cause in one sentence, the evidence with its place, and the exact command or line that fixes it. When it is not sure it gives the second candidate and the one check that tells them apart.

It names `tune-prompt`, `groom-board` or `add-role` when one of them is the fix. It sees most with `output_log` or `activity_hooks` on.

## Parameters

| Parameter | Meaning |
|-----------|---------|
| Workload folder, Workload file | Which workload is meant. A menu entry fills both in. |
| Role | The role id or agent name. Empty: it shows the roles and asks, or takes the one that is exited or missing. |
| Symptom | Exited or will not start, hangs or idles, keeps asking, does the wrong thing, or decide from what it sees. |

## Where it is wired

| Place | How you start it |
|-------|------------------|
| Workload `⋯` menu | **Skills ▸ Why stuck…** spins it for that workload. |
| Command palette | **Why stuck…** (`team.whyStuck`, no default key), for the workload that is shown. |
| Role menu | **Why is this role stuck…** on any role, with the role filled in (for a front, `<id>-<front>`). |
| Skills view | The card `why-stuck`: set the parameters, then **Spin**. |
| Terminal | `wrk skill why-stuck workload=<folder> role=<id>` |

The session is the tmux session `skill-why-stuck`, shown as the panel `skill · why-stuck` and
under **Other terminals**. The text the agent is told is `skills/why-stuck/SKILL.md`.

Back to [the list of skills](index.md).
