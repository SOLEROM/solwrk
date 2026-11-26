# wrk commands

```
wrk ls                               workload files under this directory, and known ones
wrk up      [workload] [roles…]      start missing roles (the default set if none named)
wrk down    [workload] [roles…]      stop the named roles, or the whole workload
wrk restart [workload] roles…        start roles again in place
wrk attach  [workload] role          attach this terminal to a role (detach: Ctrl-b d)
wrk status  [workload]               the folded board, and each role: up / exited / missing
wrk task ID key=value …              append a row to the board ledger
wrk next [front]                     the top open task whose dependencies are done
wrk fold                             the folded board as JSON
wrk check   [workload]               validate a workload file and print what it expands to
wrk forget  [workload]               take a workload off the menu (the file stays)
wrk add     FILE                     put a workload file on the menu without starting it
wrk skill                            the skills in the solWrk folder
wrk skill NAME [key=value …]         spin a skill: one Claude session in tmux
wrk skill NAME --stop                end that session
wrk help
```

## Which workload

`[workload]` is a path to a workload file, or the name of a workload. Without it, `wrk`
uses, in this order:

1. `$WRK_FILE`. It is set inside every pane, so an agent runs `wrk status` with no argument.
2. The `workload.yaml` found from the current directory upward.
3. The only known workload, if there is exactly one.

A name is looked up in the local file and in the known list. The known list holds every
workload file you have started with `wrk up` or added, until you remove it with
`wrk forget` or in the cockpit.

`wrk task`, `wrk next` and `wrk fold` take no workload argument. Run them inside a pane
or inside the project folder.

## Notes on each command

| Command | Notes |
|---------|-------|
| `ls` | Searches four folder levels down for `workload.yaml` and `*.workload.yaml`, and adds the known list. Prints the name, how many roles are up, and the file. |
| `up` | Starts only what is missing. Adds the file to the known list. |
| `down` | With no role named, stops every role of the workload. |
| `restart` | Needs at least one role. A role that is not running is started. |
| `attach` | A plain tmux attach. It fails with a hint if the role is not running. |
| `check` | Prints every role with its kind, agent name and tools. Roles outside the default set are marked. |
| `add` | Checks the file first. The workload then shows in the cockpit's menu, not running. |
| `skill` | Without a name, lists the skills with their parameters and defaults. With a name, starts the session `skill-<name>`; values not given come from `~/.config/solwrk/skills.yaml`, then from the skill's defaults. A skill that is running is left alone. See [The Skills view](../guide/skills-view.md). |
| `task` | See [The task board](../guide/board.md). |

## Exit codes

| Code | Meaning |
|------|---------|
| 0 | Done. |
| 1 | A role could not be started or stopped, or an unexpected error. |
| 2 | Wrong usage, a mistake in the workload file, an unknown role, or a refused board row. |

Roles, states and what start and stop do are described in
[Workloads and roles](../guide/workloads.md).
