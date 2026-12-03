# Configuration

solWrk needs no configuration to run. Everything here is optional.

All configuration is in YAML files, in three layers. The
[Config view](../guide/config-view.md) of the cockpit shows and edits all of them.

| Layer | File | Scope |
|-------|------|-------|
| General | `config/solwrk.yaml` in the solWrk folder | Every host. Kept in git. |
| Local | `~/.config/solwrk/config.yaml` | This host. |
| Local | `~/.config/solwrk/shortcuts.yaml` | This host: the cockpit's [keyboard shortcuts](../guide/shortcuts.md); the format is below. |
| Workload | each `workload.yaml` | One team. See [The workload file](workload-file.md). |

## The app settings

The general and the local file use the same keys. Every key is optional.

```yaml
workloads: [workloads/demo/workload.yaml]
workloads_dir: ~/teams
extra_sockets: [default]
model_source: claude
local_model_url: http://127.0.0.1:11434
local_model: qwen3.5:9b
poll_ms: 2000
active_within_s: 4
terminal_font_size: 13
terminal_scrollback: 2000
frame_ancestors: [http://127.0.0.1:6050]
allowed_hosts: [mybox.lan]
```

| Key | Default | Limits | Meaning |
|-----|---------|--------|---------|
| `workloads` | none | a list of paths | Workload files that are always shown in the menu, running or not. |
| `workloads_dir` | the `workloads` folder of solWrk | one folder path | Where **New workload** in the Config view creates a workload. Each workload gets its own folder there. Relative paths start at the same place as for `workloads`. |
| `extra_sockets` | none | a list of socket names | Other tmux sockets whose sessions are listed under **Other terminals**. `default` is your normal tmux server. |
| `model_source` | `claude` | `claude` or `local` | Where the Claude roles of a workload find their model: Claude Code's own models, or the local model server. A workload file can say otherwise with `defaults.model_source`. See [Models](#models). |
| `local_model_url` | `http://127.0.0.1:11434` | a server address without a path | The local model server: Ollama, or another one that speaks the Anthropic API. |
| `local_model` | none | a model name as the server lists it | The local model of a role that names none, in its own line or in its workload's `defaults`. |
| `poll_ms` | 2000 | 500 to 60000 | How often the cockpit asks tmux which roles are running, in milliseconds. |
| `active_within_s` | 4 | 1 to 600 | A role is shown as `active` when its terminal printed something within this many seconds. Not used for a role that reports through activity hooks (see [the workload file](workload-file.md)). |
| `terminal_font_size` | 13 | 8 to 32 | Text size in terminal panels, in pixels. |
| `terminal_scrollback` | 2000 | 100 to 100000 | Lines of history the browser keeps per panel. tmux keeps its own history. |
| `frame_ancestors` | none | a list of web origins | Web origins that may show the cockpit inside a frame. Without it, only the cockpit itself may. |
| `allowed_hosts` | none | a list of host names | With `--public`: extra host names by which this machine is reached. The machine's own addresses and host name are accepted already. |

How the two files combine:

- A number, a choice, a text or a single path in the local file replaces the one in the
  general file.
- A list in the local file is added to the one in the general file.
- A key in neither file has the default above.

A path under `workloads` may be absolute, may start with `~/` for your home folder, or
may be relative. A relative path starts at the solWrk folder in the general file, and at
`~/.config/solwrk/` in the local file. Do not write an absolute path in the general
file: it is shared by every host.

When the files are read:

- at the start of the cockpit;
- again after each save in the Config view, so that change is in force at once.

A change made with another editor is in force after the next save in the Config view, or
after a restart of the cockpit.

A wrong entry is ignored with a message in the cockpit's log, and the rest of the file
still counts. The Config view refuses to save a file with a wrong entry.

## Models

A Claude role is always a Claude Code session. The **model source** says where that
session finds its model:

| Source | The role runs with |
|--------|--------------------|
| `claude` (Claude Code) | One of Claude Code's own models: the role's `model`, or Claude's default when it names none. |
| `local` (Local model) | A model of the local model server on this host. Nothing is sent to Anthropic: Claude Code is started with the server's address in place of Anthropic's. |

The source is one choice for a whole workload: `defaults.model_source` in the
[workload file](workload-file.md), else `model_source` here. The roles then choose a
model of that source. In the Config view, the model fields are lists: the Claude models
under `claude`, and what the local server lists at that moment under `local`.
**Other…** in a list lets you type a name that is not listed.

The Claude list always has Claude Code's aliases (`fable`, `opus`, `sonnet`, `haiku`) and
the current full names; they need no key, because Claude Code signs in by itself. When
the cockpit is started with `ANTHROPIC_API_KEY` in its environment, the models that
Anthropic lists for that key are added.

For the local source a role is started with this in its environment, and with the
model's name as `--model`:

```
ANTHROPIC_BASE_URL=<local_model_url>  ANTHROPIC_AUTH_TOKEN=ollama  ANTHROPIC_API_KEY=
```

Variables of the shell that would send the role to another provider or rename its model
(`CLAUDE_CODE_USE_BEDROCK`, `CLAUDE_CODE_USE_VERTEX`, `ANTHROPIC_MODEL` and the like) are
taken out of the role's environment.

What you need for it:

- A server that speaks the Anthropic API at `local_model_url`. A current Ollama does.
- A model name for every Claude role: the role's `model`, the workload's
  `defaults.model`, or `local_model` here. A role with none of them does not start, and
  its pane says so.
- A model of the local server, not a Claude model: a role whose model is `opus` or
  another Claude name does not start under the local source. Its pane and the roles view
  say so.
- A model that can use tools. A small model may not follow a role's prompt well.

Claude Code does not know the context window of a local model and assumes a large one.
Set the window in the server (for Ollama: the context length of the model) to what the
role needs.

A change of the source or of a model is in force for a role when it is next started.
The skills of the Skills view always run with Claude Code's own models.

## The keyboard shortcuts

`~/.config/solwrk/shortcuts.yaml` holds what differs from the default shortcuts of the
cockpit. It is on the host, not in the browser, so every browser that opens this cockpit
has the same shortcuts. The file is optional; without it the defaults apply. The
**Keyboard shortcuts** page of the [Config view](../guide/config-view.md) writes it, and
you can write it by hand.

```yaml
bindings:
  palette.open: Ctrl+Shift+Space          # one combo
  view.help: [Ctrl+Alt+H, Ctrl+Alt+1]     # several, at most three
  panel.hide: []                          # none: the default is taken away
```

- The one key is `bindings`: command ids with their combos. The ids are in the table of
  [Keyboard shortcuts](../guide/shortcuts.md). A command that is not named keeps its
  default.
- A combo is written as modifiers and one key, joined by `+`: `Ctrl`, `Alt`, `Shift`,
  `Meta` (Super, or Cmd on a Mac), then a letter, a digit, a function key `F1` to `F12`,
  or one of `ArrowLeft` `ArrowRight` `ArrowUp` `ArrowDown` `Enter` `Tab` `Escape` `Space`
  `Backspace` `Delete` `Insert` `Home` `End` `PageUp` `PageDown` `Minus` `Equal`
  `BracketLeft` `BracketRight` `Backslash` `Semicolon` `Quote` `Comma` `Period` `Slash`
  `Backquote`. Case and the order of the modifiers do not matter; `Control`, `Cmd`,
  `Super`, `Option`, `Esc`, `Left` and the like are understood.

A save through the cockpit is refused, with the reason, when:

- a combo is not well-formed, or names a command that does not exist;
- a combo has no Ctrl, Alt or Meta and is not a function key: it would swallow typing;
- a combo is one that browsers keep for themselves (`Ctrl+T`, `Ctrl+N`, `Ctrl+W`, the same
  with Shift, `Ctrl+Tab`, `Ctrl+PageUp`, `Ctrl+PageDown`, and their Cmd forms);
- one combo is given to two commands, or to a command while it is still the default of
  another. In the second case give the other command another combo, or none (`[]`).

A file edited by hand is read with the same rules, but nothing is refused: a wrong entry
is left out, a combo given twice stays with the command that comes first in the list of
commands (a command named in the file before a default), and the rest holds. A file that
is not YAML, or not a regular file, is not used at all and the defaults apply. The cockpit
says once that the file has a mistake, and the Config page shows which.

## The port

The cockpit listens on the port in the `.port` file of the solWrk folder (6009).
`./run.sh --port N` overrides it for one run.

## The access token

The token is in `~/.config/solwrk/token`, readable by you only. It is created at the
first start. The sign-in link carries it.

To change the token: delete the file and restart the cockpit. Every browser must then
sign in again with the new link.

## Environment variables

| Variable | Default | Meaning |
|----------|---------|---------|
| `SOLWRK_TMUX_SOCKET` | `solwrk` | The tmux socket name for all roles. |
| `SOLWRK_CONFIG_DIR` | `~/.config/solwrk` | Where the local config file and the token are. |
| `SOLWRK_GENERAL_CONFIG` | `config/solwrk.yaml` in the solWrk folder | The general config file. The tests point it at a temporary file. |
| `SOLWRK_STATE_DIR` | `~/.local/state/solwrk` | Where the known list, the menu state, the layouts, the activity files, the output logs, the board events and the locks are. `wrk` in a pane and the cockpit must see the same folder. |
| `SOLWRK_CLAUDE` | `claude` | The Claude command that roles and skills start. A workload may override it for its own roles with the top-level `claude_command` key (see `workload-file.md`); skills always use this env var. |
| `SOLWRK_SKILLS_DIR` | `skills` in the solWrk folder | Where the skills are. The tests point it at a temporary folder. |

`XDG_CONFIG_HOME` and `XDG_STATE_HOME` are respected when the two `SOLWRK_…_DIR`
variables are not set.

## Where solWrk keeps its own files

| Place | What |
|-------|------|
| `config/solwrk.yaml` in the solWrk folder | The general app settings. |
| `~/.config/solwrk/config.yaml` | The local app settings. The file is optional. |
| `~/.config/solwrk/shortcuts.yaml` | The keyboard shortcuts that differ from the defaults. The file is optional. |
| `~/.config/solwrk/token` | The access token. |
| `~/.config/solwrk/skills.yaml` | Parameter values saved in the Skills view, per skill. |
| `~/.local/state/solwrk/known.json` | The workload files you have started or added. |
| `~/.local/state/solwrk/menu.json` | The workload files removed from the menu, and the workload the cockpit showed last. |
| `~/.local/state/solwrk/layouts/` | Per workload: its workspace (`ws.<name>.json`, saved by itself) and the layouts you saved under a name (`named.<name>.json`). A `user.<name>.json` is the one saved layout of earlier versions; it is taken over as the layout `Saved layout` and then left alone. |
| `~/.local/state/solwrk/activity/<workload>/<role>.jsonl` | With `activity_hooks: true`: one line per hook of a Claude role. Started afresh when the role starts. |
| `~/.local/state/solwrk/logs/<workload>/<role>.log` | With `output_log: true`: what the role printed. |
| `~/.local/state/solwrk/events/<board key>.jsonl` | For a fenced board: its events, who acknowledged them, and the wake hints sent. One file per ledger; the key is a hash of the ledger's real path. Append-only. Delete it only while no role of the board runs: unread events are then gone, and those that the ledger still asks for are written again as unread. |
| `~/.local/state/solwrk/locks/` | The lock files: `board-<board key>.lock` per ledger and `tmux-<socket>.lock` per tmux socket. Empty files that are never removed; the lock itself is in the kernel. |
| `~/.config/systemd/user/solwrk.service` | The service unit, if installed. |
| the browser | The token, the width of the left menu, and whether it is collapsed. Stored for the cockpit's own address only. |

The cockpit writes into the solWrk folder only when you save the general settings in the
Config view. It writes into your project only when you save a workload file there.
Everything else in a project is written by the roles themselves and by the board commands
of `wrk` (`wrk task`, and on a fenced board `wrk claim`, `complete`, `fail`, `release`,
`cancel`, `reopen`, `reconcile` and the lifecycle commands), which append to the board
file and to nothing else. How these files work together is in
[How the team talks](../guide/ipc.md).

## tmux settings

`runner/tmux.conf` holds the settings of the solWrk tmux server. They are applied by
`wrk up`. Your own `~/.tmux.conf` is not used.

| Setting | Effect |
|---------|--------|
| `remain-on-exit on` | A role that exits stays visible as "exited". |
| `status off` | No tmux status line; the panel title names the role. |
| `mouse on` | The wheel scrolls history. |
| `window-size latest` | The client used last sets the size. |
| `history-limit 50000` | Lines of history per role. |

## Per workload

Everything about one team is in its `workload.yaml`. See
[The workload file](workload-file.md). The Config view edits it as a form or as text.
