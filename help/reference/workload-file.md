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
root: .
name_prefix: ""
defaults:
  kind: claude
  permission_mode: acceptEdits
  tools: [Bash, Read, Write, Edit, Grep, Glob]
  model: null
board:
  file: ops/board/queue.jsonl
  fields: [id, title, objective, target, status, owner, priority, depends_on, acceptance, why, result, ts]
  status_enum: [open, claimed, blocked, done, dropped]
  front_field: target
  columns: [status, priority, target, objective, id, title]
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
| `root` | no | The working directory of every role, relative to this file. Default `.` |
| `name_prefix` | no | Put before every agent `--name`. Up to 16 letters, digits, `-` or `_`. Use it when two workloads have roles with the same id. |
| `defaults` | no | Values for roles that do not set their own. |
| `board` | no | The task board. Without it the workload has no board. |
| `state` | no | Folders the cockpit may show, as `key: folder`. |
| `roles` | yes | The list of roles. It must not be empty. |
| `presets` | no | Layout buttons for the cockpit's bottom bar. |

## `defaults`

| Key | Default | Meaning |
|-----|---------|---------|
| `kind` | `claude` | `claude` or `shell`. |
| `permission_mode` | `acceptEdits` | The Claude permission mode. All Claude roles of one workload must use the same one. |
| `tools` | `[Bash, Read, Write, Edit, Grep, Glob]` | The allowed tools. |
| `model` | none | The model. Without it Claude uses its own default. |

## `board`

| Key | Default | Meaning |
|-----|---------|---------|
| `file` | required | The ledger file, relative and inside `root`. |
| `fields` | `id, title, objective, target, status, owner, priority, depends_on, acceptance, why, result, ts` | The known fields. `wrk task` warns about any other key. |
| `status_enum` | `open, claimed, blocked, done, dropped` | The allowed values of `status`. It must include `open` and `done`. |
| `front_field` | `target` | The field that `wrk next <front>` compares with the front. |
| `columns` | `status, priority, target, objective, id, title` | The columns of the board table. |

See [The task board](../guide/board.md).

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
| `permission_mode` | claude | Must be equal for all Claude roles. |
| `model` | claude | The model of this role. |
| `command` | shell | The command to run. Without it the role is an interactive login shell. |
| `pin` | all | `true` keeps the role in the left column of the layouts. |
| `fronts` | all | A list of fronts. The role becomes `<id>-<front>` for each. |
| `default_up` | all | Without `fronts`: `true` or `false`, whether `wrk up` starts the role when no role is named (default `true`). With `fronts`: the list of fronts to start (default all). |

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
