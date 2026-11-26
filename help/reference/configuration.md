# Configuration

solWrk needs no configuration to run. Everything here is optional.

All configuration is in YAML files, in three layers. The
[Config view](../guide/config-view.md) of the cockpit shows and edits all of them.

| Layer | File | Scope |
|-------|------|-------|
| General | `config/solwrk.yaml` in the solWrk folder | Every host. Kept in git. |
| Local | `~/.config/solwrk/config.yaml` | This host. |
| Workload | each `workload.yaml` | One team. See [The workload file](workload-file.md). |

## The app settings

The general and the local file use the same keys. Every key is optional.

```yaml
workloads: [workloads/demo/workload.yaml]
workloads_dir: ~/teams
extra_sockets: [default]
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
| `poll_ms` | 2000 | 500 to 60000 | How often the cockpit asks tmux which roles are running, in milliseconds. |
| `active_within_s` | 4 | 1 to 600 | A role is shown as `active` when its terminal printed something within this many seconds. |
| `terminal_font_size` | 13 | 8 to 32 | Text size in terminal panels, in pixels. |
| `terminal_scrollback` | 2000 | 100 to 100000 | Lines of history the browser keeps per panel. tmux keeps its own history. |
| `frame_ancestors` | none | a list of web origins | Web origins that may show the cockpit inside a frame. Without it, only the cockpit itself may. |
| `allowed_hosts` | none | a list of host names | With `--public`: extra host names by which this machine is reached. The machine's own addresses and host name are accepted already. |

How the two files combine:

- A number or a single path in the local file replaces the one in the general file.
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
| `SOLWRK_STATE_DIR` | `~/.local/state/solwrk` | Where the known list, the menu state and the layouts are. |
| `SOLWRK_CLAUDE` | `claude` | The Claude command that roles and skills start. |
| `SOLWRK_SKILLS_DIR` | `skills` in the solWrk folder | Where the skills are. The tests point it at a temporary folder. |

`XDG_CONFIG_HOME` and `XDG_STATE_HOME` are respected when the two `SOLWRK_…_DIR`
variables are not set.

## Where solWrk keeps its own files

| Place | What |
|-------|------|
| `config/solwrk.yaml` in the solWrk folder | The general app settings. |
| `~/.config/solwrk/config.yaml` | The local app settings. The file is optional. |
| `~/.config/solwrk/token` | The access token. |
| `~/.config/solwrk/skills.yaml` | Parameter values saved in the Skills view, per skill. |
| `~/.local/state/solwrk/known.json` | The workload files you have started or added. |
| `~/.local/state/solwrk/menu.json` | The workload files removed from the menu, and the workload the cockpit showed last. |
| `~/.local/state/solwrk/layouts/` | Per workload: its workspace (`ws.<name>.json`, saved by itself) and the layout you saved (`user.<name>.json`). |
| `~/.config/systemd/user/solwrk.service` | The service unit, if installed. |
| the browser | The token, the width of the left menu, and whether it is collapsed. Stored for the cockpit's own address only. |

The cockpit writes into the solWrk folder only when you save the general settings in the
Config view. It writes into your project only when you save a workload file there.
Everything else in a project is written by the roles themselves and by `wrk task` (the
board file).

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
