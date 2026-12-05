# The workload file

One `workload.yaml` describes one team. Check a file with `wrk check path/to/workload.yaml`.
A mistake is reported with the file and line, for example:

```
workload.yaml:14: roles[2].kind must be one of: claude, shell
```

An unknown key is an error, so a typing mistake does not pass silently.

## Full example

```yaml
name: orchard
# base: orchard  # workspace group key; set the same in another file to share the board
root: .
name_prefix: ""
activity_hooks: false
output_log: false
output_log_max_kb: 4096
claude_command: claude
defaults:
  kind: claude
  permission_mode: acceptEdits
  tools: [Bash, Read, Write, Edit, Grep, Glob]
  disallowed_tools: [Agent]
  model_source: claude
  model: null
board:
  file: ops/board/queue.jsonl
  fields: [id, title, objective, target, status, owner, priority, depends_on, acceptance, why, result, ts]
  status_enum: [open, claimed, blocked, done, dropped]
  front_field: target
  columns: [status, priority, target, objective, id, title]
loop:                          # optional: run the team with nobody at the terminals
  role: mgr
  until: "npm test"
  max_iterations: 20
  max_minutes: 120
  fresh_context: false
  on_done: leave
state:
  findings: ops/findings
  reports: ops/reports
roles:
  - id: mgr
    prompt: builtin:mgr
    boot: builtin:mgr
    pin: true
  - id: wrk
    prompt: builtin:worker
    boot: builtin:worker
    fronts: [gateway, ingest]
    default_up: [gateway]
  - id: logs
    kind: shell
    command: "tail -F var/app.log"
presets:
  - { name: "Manager focus", layout: mgr-wide }
```

## Top level

| Key | Required | Meaning |
|-----|----------|---------|
| `name` | yes | The workload id. Letters, digits, `-` and `_`; at most 40 characters. |
| `base` | no | Workspace group key: letters, digits, `-` and `_`, like `name`. Workloads with the same `base` are shown as one group. Default: the `name`. See "Workspace groups" below. |
| `root` | no | The working directory of every role, relative to this file. Default `.` |
| `name_prefix` | no | Put before every agent `--name`. Up to 16 letters, digits, `-` or `_`. Use it when two workloads have roles with the same id. |
| `activity_hooks` | no | `true` starts every Claude role with hooks that report `working`, `idle` and `needs you` to the cockpit. Default `false`. See "Activity hooks" below. |
| `output_log` | no | `true` writes everything each role prints to a file in the solWrk state folder, to read back after the role was stopped. Default `false`. See "Output log" below. |
| `output_log_max_kb` | no | The most disk one role's log may take, in kB: a whole number from 64 to 1048576. Default `4096` (4 MB). Used only while `output_log` is `true`. |
| `claude_command` | no | The command that starts Claude for every role of this workload (letters, digits, `.`, `_`, `/`, `+`, `-`; a name on PATH or a path). Use it when a workload needs its own Claude build, e.g. `claude-alt`. Overrides the `SOLWRK_CLAUDE` env var. Default: `SOLWRK_CLAUDE` or `claude`. |
| `defaults` | no | Values for roles that do not set their own. |
| `board` | no | The task board. Without it the workload has no board. |
| `loop` | no | Run the team as a loop with nobody at the terminals: `wrk loop` gives one role one more turn until a goal is reached. See [`loop`](#loop). |
| `state` | no | Folders the cockpit may show, as `key: folder`. |
| `roles` | yes | The list of roles. It must not be empty. |
| `presets` | no | Layout buttons for the cockpit's bottom bar. |

## Disallowed tools

`tools` is the list of tools a role uses without asking. It takes no tool away: a role
can still reach every other tool, and some need no permission at all. `disallowed_tools`
is the list of tools the role cannot use, passed to Claude as `--disallowedTools`.

The default is `[Agent]`, the tool that starts subagents. In a workload the roles are
the team: a role that starts subagents of its own does work that no pane, board row or
activity mark shows. To let a role start them, give it an empty list:

```yaml
defaults:
  disallowed_tools: [Agent]      # the default, written out
roles:
  - id: research
    prompt: prompts/research.md
    disallowed_tools: []         # this role may start subagents
```

A name may hold Claude's own pattern `*`. `mcp__*` takes away every MCP tool, also those
of the connectors of your Claude account; `mcp__<server>__*` those of one server. A team
that needs none of them is better off without: a role that reaches for a tool outside its
`tools` list stops and asks, and no peer answers that question.

```yaml
defaults:
  disallowed_tools: [Agent, "mcp__*"]
```

With an empty list the flag is left out. A name that the Claude build in use does not
know is ignored by it: an older Claude Code calls the same tool `Task`, so a workload
that runs one through `claude_command` sets `disallowed_tools: [Task]`. Skills are not
workload roles and are not affected.

## Workspace groups

Two or more workload files can work on the same board, state folders and working
directory. Give each file the same `base`, and point each at the same `root`, `board`
and `state` folders:

```yaml
# workload_east.yaml
name: survey-east
base: survey
root: .

# workload_west.yaml
name: survey-west
base: survey
root: .
```

`base` only declares the group. It does not copy `root`, `board` or `state` from one file
to the other: what is shared is what the files themselves point at.

What the cockpit shows for a group:

- A "group" badge on each workload in the tree, and "shared" on its board entry.
- On the board panel, "shared · N workloads" when the other workloads of the group use
  the same ledger file.
- In the flow diagram, the Claude roles of the other workloads of the group, with their
  links to this workload's board and state folders.
- A reload of one workload's config reloads the panels of the whole group.

What stays separate (keyed by `name`, not `base`):

- Tmux sessions, terminal ids, activity files, output logs and named layouts.
- Each workload has its own set of panels in the cockpit.

Use `name_prefix` so that agents from different workloads have distinct names
(for example `east_mgr` and `west_mgr`). The template variable `{{base}}` holds the group key.

## Activity hooks

With `activity_hooks: true`, `wrk` starts each Claude role with `claude --settings {…}`.
The settings hold hooks only; your own Claude settings, the role's tools and its
permission mode stay as they are. Each hook runs `runner/activity-hook.sh`, which appends
one line to `~/.local/state/solwrk/activity/<workload>/<role>.jsonl`:

```
{"ts":1795700725,"e":"prompt","i":"0b6f0c1e-…"}
```

`i` is the role instance (`WRK_INSTANCE`): it says which start of the role the line is
from. A fenced board reads it to tell whether the owner of a claim has started to work.

| Word | Written when (Claude hook) | The cockpit shows |
|------|----------------------------|-------------------|
| `start` | the role is launched (written by `wrk`) | `idle` |
| `prompt` | a turn starts: you typed, a peer sent a message, or Claude started one itself (`UserPromptSubmit`) | `working` |
| `tool` | before and after a tool call (`PreToolUse`, `PostToolUse`, `PostToolUseFailure`, `ElicitationResult`) | `working`, if a turn is under way |
| `ask` | Claude shows a permission, a plan approval or a question (`PermissionRequest`, `Elicitation`) | `needs you` |
| `stop` | the turn ends (`Stop`, `StopFailure`) | `idle` |
| `idle` | Claude has waited for input for a while (`Notification`, kind `idle_prompt`) | `idle` |
| `end` | the session ends (`SessionEnd`). On a fenced board the runner then runs one `wrk reconcile` pass two seconds later, so a task the role held does not wait for a reply that never comes. | the output-based word |
| `fail` | an API error ended the turn or paused the session (see "When an agent stops on an API error") | `API error`, with the error and whether the manager was told |

The hooks cannot change what an agent does. The script does not read the prompt or the
tool call, prints nothing, and always succeeds, so it cannot block a tool or add text to
a conversation. Messages between agents (`SendMessage`) do not depend on it.

The file is started afresh each time the role starts, and removed when the role is
started with hooks off. A role started before you turned the hooks on reports nothing
until you restart it; until then the cockpit shows the output-based word.

### When an agent stops on an API error

A manager dispatches a task with `SendMessage` and waits for the reply. If an API error
stops the worker (a rate limit, a server error, a request its model's safeguards flagged),
no reply comes. With activity hooks on, the runner catches this and tells the manager.

Two signals are caught:

| What Claude does | Hook | Error in the report |
|------------------|------|---------------------|
| ends the turn on the error | `StopFailure` | Claude's error type: `rate_limit`, `overloaded`, `server_error`, `invalid_request`, `authentication_failed`, `billing_error`, `max_output_tokens`, … |
| pauses the session at the dialog "Session paused" (an interactive session whose request the safeguards flagged, or a usage limit) | `Notification`, kind `permission_prompt`, message "Session paused" | `session_paused`, with the reason read from the role's screen |

Both run `wrk role-failed`, which does two things:

1. It appends a `fail` line with the error to the role's activity file. The cockpit marks
   the role `API error` (amber, not blinking) until the role's next turn starts.
2. It types one line into the terminal of the role `mgr` and presses Enter, which wakes
   the manager like any prompt:

   ```
   [wrk failure] agent demo-worker (role worker) stopped on an API error: session_paused — "Fable 5.2's safeguards flagged this message. …". Its session is paused at a dialog and it will not reply. Decide: `wrk restart worker` and send it a task (a changed one, if the task was the cause), or skip the task and record why.
   ```

On a [fenced board](../guide/board.md#a-fenced-board) step 2 is different. The failure is
written as a `role_failed` event for the manager, which is kept until the manager
acknowledges it, also across the manager's own restart. The line typed into the manager's
terminal is then only the hint `[wrk] N unread events — run: wrk events`; the manager
reads the error with `wrk events`. With no `mgr` role, or when the manager itself failed,
the event is for you: `wrk events` in a shell and the board panel show it.

Then it appends the `fail` line once more, with `told`: whether the line reached the
manager. When it did not (the manager is not running, the workload has no `mgr`, or the
manager itself failed), the role's tooltip says that no manager was told. On a fenced board the event waits all
the same and is offered when the manager is up again. The badge stays
`API error`: the role shows no dialog, so there is nothing to answer. The same holds when
that second line never comes (the command was killed): after its time limit the failure
counts as told to nobody.

What you can do with such a role: type it a new or changed prompt (its next turn takes
the mark off), `wrk restart <role>`, or leave it; a failed role blocks nothing by itself.

The manager decides. The built-in manager prompt (`builtin:mgr`) and the demo's tell it
how: send the task again after a passing error, `wrk restart <role>` for a session that
keeps failing or is paused, or record the task as `blocked` and go on when the request
itself was refused. A manager prompt of your own needs the same paragraph; copy it from
`runner/roles/mgr.md` ("WHEN A PEER FAILS"), or for a fenced board from
`runner/roles/mgr.fenced.md` ("EVENTS", `role_failed`). There the manager restarts the
role with `wrk restart <role> --expect-instance <the instance in the event>`, so that a
late reaction cannot stop a replacement.

Limits:

- The report goes to the role with the id `mgr`, whoever sent the task. A workload without
  a `mgr` role, and a failure of the manager itself, are only marked in the cockpit.
- The line is typed into the manager's terminal. If you are typing there at that moment,
  it lands in your text. On a plain board the error is then lost with it; on a fenced board
  only the hint is, and it is typed again.
- A paused session stays at its dialog until you answer it or the role is restarted.
- Without activity hooks nothing is caught.

`SOLWRK_LIVE=1 npx vitest run tests/failure.live.test.ts` checks all of this with real
sessions: a helper on Fable 5.2 gets a task its safeguards flag, and a Haiku manager must
wake and record the task as blocked. It uses your Claude login and costs about one dollar.

## Output log

After `wrk down` the history of a terminal is gone. With `output_log: true`, `wrk` tells
tmux to copy what each role's pane prints (`pipe-pane`) to a file, so that you can read it
later: in the cockpit with **Open output log** in the role's menu, or in a terminal with
`less -R` on the file that `wrk logs` prints.

**The log holds everything the role printed**: commands and their output, what an agent
showed of files, and any password, token or key that appeared on the screen. It is off
unless you turn it on, per workload. Keys you type are logged only as far as the program
echoes them; a password typed at a prompt that does not echo is not in the log.

| | |
|---|---|
| Where | `~/.local/state/solwrk/logs/<workload>/<role>.log`, and `<role>.log.1` once the log has been rotated. In the state folder of solWrk, never in the workload's own folder. |
| Who can read it | Your user only: the folders have mode 0700, the files 0600. |
| What it is | The raw output of the terminal, with its colour and cursor codes. |
| Which roles | Every role of the workload, agents and shells. There is no setting per role. Skill sessions and "other terminals" are never logged. |
| The limit | `output_log_max_kb` per role. When the file reaches half of it, it becomes `<role>.log.1`, in place of the one before, and a new file starts. So the oldest output is dropped, the newest half of the limit at least is always kept, and the two files together never take more than the limit. |
| When it starts | When a role is started or restarted with the option on. A role that was already running is not logged until you restart it. |
| When it stops | When the role is stopped, or restarted after the option was taken out. A running role stays logged until then; the cockpit marks it `log` all the while. |
| Restart | The log goes on in the same file. Each start adds a line `--- solWrk: <role> started <time> ---`. |
| `wrk down` | Stops the writing and keeps the files. That is the purpose. |
| Deleting | **Delete output log…** in the role's menu or in the log panel, or `wrk logs [workload] --delete [roles…]`. The log of a role that is being logged is emptied and goes on from there. Nothing deletes a log by itself: the limit only caps it. |

`wrk up` says `output log: ON` with the folder when it starts roles of such a workload,
`wrk status` marks each logged role `[output logged]`, and `wrk logs` lists the files.
If the log file cannot be written, the role starts all the same and `wrk` says
`no output log` with the reason.

## `defaults`

| Key | Default | Meaning |
|-----|---------|---------|
| `kind` | `claude` | `claude` or `shell`. |
| `permission_mode` | `acceptEdits` | The Claude permission mode. All Claude roles of one workload must use the same one. |
| `tools` | `[Bash, Read, Write, Edit, Grep, Glob]` | The allowed tools. |
| `disallowed_tools` | `[Agent]` | The tools a role cannot use at all. See "Disallowed tools" below. |
| `model_source` | the app setting `model_source` | `claude` or `local`: where the Claude roles of this workload find their model. `claude` is Claude Code's own models. `local` is the local model server of the [app settings](configuration.md#models), which Claude Code then talks to instead. One choice for the whole workload. |
| `model` | none | The model of every role that names none: a model of the source above. Without it, under `claude`, Claude uses its own default; under `local`, the app setting `local_model` is used. |

## `board`

| Key | Default | Meaning |
|-----|---------|---------|
| `file` | required | The ledger file, relative and inside `root`. |
| `fields` | `id, title, objective, target, status, owner, priority, depends_on, acceptance, why, result, ts` | The known fields. `wrk task` warns about any other key. |
| `status_enum` | `open, claimed, blocked, done, dropped` | The allowed values of `status`. It must include `open` and `done`. |
| `front_field` | `target` | The field that `wrk next <front>` compares with the front. |
| `columns` | `status, priority, target, objective, id, title` | The columns of the board table. |
| `fenced` | `false` | `true`: tasks change state only through checked commands (`wrk claim`, `wrk complete`, …), and a worker that goes away does not leave a task claimed. It needs `activity_hooks: true` and the five default statuses in `status_enum`. Give the workload a shell role with `command: "exec wrk reconcile --watch"`; `wrk check` says when it is missing. The library prompts `builtin:mgr` and `builtin:worker` then use the fenced commands; a prompt of your own must do so too. See [A fenced board](../guide/board.md#a-fenced-board). |

See [The task board](../guide/board.md).

## `loop`

```yaml
loop:
  until: "npm test"
  max_iterations: 20
```

| Key | Default | Meaning |
|-----|---------|---------|
| `role` | `mgr` | The Claude role that gets the turns: a role id as `wrk check` prints it (`wrk-ingest` for a front). |
| `prompt` | a built-in line | The text of a turn: inline text, or a file beside the workload file. It is typed as one line after the mark `[wrk loop]`. Variables: those of the role's prompt, and `{{iteration}}`, `{{max_iterations}}`, `{{reason}}` (why the goal is not reached). |
| `until` | none | A shell command of one line, run in `root` while the team is idle. Status 0: the goal is reached. Without it the board decides: no task `open` or `claimed`. |
| `max_iterations` | `20` | The most turns one run of `wrk loop` gives: 1 to 1000. |
| `max_minutes` | `120` | The most minutes one run of `wrk loop` takes: 1 to 10080 (a week). |
| `fresh_context` | `false` | `true`: the role is restarted before each turn, so every iteration starts with an empty context. |
| `on_done` | `leave` | `down`: stop the team when the goal is reached. A loop that ends without reaching it never stops the team. |

The block needs `activity_hooks: true`, and a goal: a `board`, or `until`, or both. It
only declares the loop; `wrk loop` runs it, by hand or as a shell role with
`command: "exec wrk loop"`. `wrk check` prints the block in one line and says when no
role runs it. See [Running a team as a loop](../guide/loop.md).

## `state`

```yaml
state:
  findings: ops/findings
  reports: ops/reports
```

Each key is a short lowercase word, and each folder is relative and inside `root`. Every
key becomes a read-only entry under the workload in the cockpit, and a template variable
of the same name.

## `roles`

| Key | Applies to | Meaning |
|-----|-----------|---------|
| `id` | all | The role id. Required. |
| `kind` | all | `claude` or `shell`. Default from `defaults`. |
| `prompt` | claude | Required. `builtin:<name>` or a file path. |
| `boot` | claude | The first message: `builtin:<name>`, a file path, or inline text. |
| `tools` | claude | The allowed tools of this role. |
| `disallowed_tools` | claude | The tools this role cannot use at all, instead of the list in `defaults`. `[]` takes none away. |
| `permission_mode` | claude | Must be equal for all Claude roles. |
| `model` | claude | The model of this role: a model of the workload's model source. Default from `defaults`. |
| `command` | shell | The command to run. Without it the role is an interactive login shell. |
| `claude_command` | claude | The command that starts Claude for this role only, instead of the workload's `claude_command`. Same characters as the top-level key. |
| `pin` | all | `true` keeps the role in the left column of the layouts. |
| `fronts` | all | A list of fronts. The role becomes `<id>-<front>` for each. |
| `default_up` | all | Without `fronts`: `true` or `false`, whether `wrk up` starts the role when no role is named (default `true`). With `fronts`: the list of fronts to start (default all). |
| `title_side` | all | `left` or `right`: which side of the terminal panel the role name label appears on. Default `right`. |
| `title_color` | all | Hex color (`"#rgb"` or `"#rrggbb"`, in quotes) for the role name label in the terminal panel, e.g. `"#58a6ff"`. |
| `border_color` | all | Hex color for this panel's border in a layout, e.g. `"#3fb950"`. |
| `border_width` | all | Thickness of this panel's border in px, a whole number from 0 to 5. Without it the panel has the cockpit's own border. |
| `bgcolor` | all | Hex color for the background of this role's terminal panel, e.g. `"#1a1e26"`. Applies in every layout, and shows as a dot on the panel's tab. |

A Claude key on a shell role, or `command` on a Claude role, is an error. Two roles with
the same id are an error.

Prompts and boot turns are described in [Prompts and boot turns](../guide/prompts.md).

## `presets`

```yaml
presets:
  - { name: "Side by side", layout: grid }
```

`layout` is one of `mgr-wide`, `grid`, `all`, `knowledge`. The layouts are described in
[The cockpit](../guide/cockpit.md). Without `presets` the cockpit shows all four.

In the cockpit, an arrangement of your own can take the place of one of these buttons
for the workload, without a change to this file: see "Replace a built-in layout" in
[The cockpit](../guide/cockpit.md).
