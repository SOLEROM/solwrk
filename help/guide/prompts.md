# Prompts and boot turns

A Claude role is told two things when it starts.

- The **prompt** is appended to Claude's system prompt. It says who the agent is and how
  it works. Every Claude role needs one.
- The **boot turn** is the first message the agent receives. It is optional. Without it
  the agent starts and waits.

## Where they come from

```yaml
- id: mgr
  prompt: builtin:mgr              # from the role library
  boot: builtin:mgr
- id: reviewer
  prompt: prompts/reviewer.md      # a file, relative to the workload file
  boot: "BOOT: You are `{{name}}`. Say that you are up, then wait."   # inline text
```

| Form | `prompt` | `boot` |
|------|----------|--------|
| `builtin:<name>` | `runner/roles/<name>.md` | `runner/roles/boot/<name>.txt` |
| a file path | relative to the workload file | relative to the workload file |
| inline text | not allowed | allowed |

A value with no spaces is tried as a file path first.

## The role library

Four roles ship in `runner/roles/`. Each has a prompt and a boot turn.

| Name | Role |
|------|------|
| `mgr` | The manager. The only task authority, and the human's point of contact. It gives tasks to workers and keeps the board. |
| `worker` | A worker pinned to one front. It does the actual work on that front. |
| `scribe` | The only writer of findings and reports, so two agents never overwrite one note. |
| `ask` | The explainer. It is read-only and answers questions from what is written. |

The built-in prompts use `{{findings}}` and `{{reports}}`. A workload that uses them
must declare the `state` keys `findings` and `reports`.

`mgr` and `worker` have a second wording for a [fenced board](board.md#a-fenced-board):
`mgr.fenced.md`, `worker.fenced.md` and `boot/mgr.fenced.txt`. A workload with
`board.fenced: true` gets these under the same names `builtin:mgr` and `builtin:worker`.
They use `wrk claim`, `wrk complete` and `wrk events` where the plain ones use
`wrk task <id> status=…`. A prompt of your own for a fenced board must do the same: copy
the paragraphs "THE BOARD" and "EVENTS" from `runner/roles/mgr.fenced.md`, and steps 5
and 6 with the paragraph on a refused command from `runner/roles/worker.fenced.md`.

## Template variables

Prompts and boot turns are templates. `{{name}}` is replaced when the role starts.

| Variable | Value |
|----------|-------|
| `{{workload}}` | The workload name. |
| `{{base}}` | The workspace group key (`base`); the workload name when the file sets none. |
| `{{role}}` | This role's id. |
| `{{name}}` | This agent's `--name`. |
| `{{front}}` | This role's front, or empty. |
| `{{fronts}}` | All fronts of the workload, comma separated. |
| `{{mgr}}`, `{{scribe}}`, `{{ask}}` | The agent names of those roles. |
| `{{workers}}` | The agent names of all roles that have a front. |
| `{{team}}` | The agent names of all Claude roles. |
| `{{board_file}}` | The board file, relative to the root. |
| `{{board_fields}}`, `{{status_enum}}`, `{{front_field}}` | The board settings. |
| one per `state` key | The folder of that key, relative to the root. For example `{{findings}}`. |

An unknown variable is an error. `wrk check` reports it with the role and the name of
the variable, so a prompt never reaches an agent half filled.

## Good to know

- `wrk check` renders every prompt and boot turn, so a missing file or a wrong variable
  is found before anything starts.
- A prompt can be long. It does not pass through the tmux command line.
- Agents can run `wrk` themselves: `wrk status`, `wrk next`, `wrk task …`, and on a fenced
  board `wrk claim`, `wrk complete`, `wrk fail` and `wrk events`. That is how the built-in
  roles read and update the board.

Next: [The task board](board.md) and [How the team talks](ipc.md).
