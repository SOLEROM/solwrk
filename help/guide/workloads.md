# Workloads and roles

A **workload** is one team. It is described by one `workload.yaml`, which gives the team
a name, a working directory (`root`) and a list of **roles**. Every key is described in
[The workload file](../reference/workload-file.md).

## Roles

A role is one terminal. There are two kinds.

| Kind | What runs in it |
|------|-----------------|
| `claude` | A Claude Code session, started with a stable name, a permission mode, a list of allowed tools, a system prompt, and an optional first message (the boot turn). |
| `shell` | A login shell in the workload root. With `command`, it runs that command instead, for example `tail -F var/app.log`. |

A Claude role is started like this:

```
claude --name <name> --permission-mode <mode> --allowedTools <tools…> --append-system-prompt <prompt> [--model <m>] <boot turn>
```

The `--name` is `name_prefix` followed by the role id. Agents talk to each other by
these names, so they must be unique on the machine. If two workloads both have a `mgr`,
give one of them a `name_prefix`.

All Claude roles of one workload must use the same permission mode. `wrk check` refuses
a file that mixes them.

## Fronts

A role with `fronts` becomes one role per front:

```yaml
- id: wrk
  prompt: builtin:worker
  fronts: [gateway, ingest]      # becomes wrk-gateway and wrk-ingest
  default_up: [gateway]          # `wrk up` with no role named starts only this one
```

Each of them knows its own front (`{{front}}` in its prompt, `WRK_FRONT` in its
environment) and works only on that area.

## Where a role runs

Each role has its own tmux session, named `<workload>__<role>`, on a tmux socket of its
own called `solwrk`. Your own tmux server and `~/.tmux.conf` are not touched. To see the
sessions from a shell:

```
tmux -L solwrk list-sessions
```

The session's working directory is the workload root. Inside every pane these variables
are set:

| Variable | Value |
|----------|-------|
| `WRK_FILE` | The workload file. `wrk` inside the pane uses it, so `wrk status` needs no argument. |
| `WRK_WORKLOAD` | The workload name. |
| `WRK_ROLE` | The role id. |
| `WRK_FRONT` | The role's front, or empty. |
| `WRK_BIN` | The folder that holds `wrk`. It is first on `PATH`. |

## Role states

| State | Meaning |
|-------|---------|
| **up** | The session exists and its program is running. |
| **exited** | The program ended. The session and its last output stay visible. |
| **missing** (shown as "not running") | There is no session. |

## Start, stop, restart

| Command | What it does |
|---------|--------------|
| `wrk up` | Starts what is missing. A role that is up is left alone. A role that exited is started again in the same session. With no role named, it starts the default set. |
| `wrk down` | Ends the tmux session of the named roles, or of the whole workload. Files and the board stay. |
| `wrk restart` | Ends the role's program and starts it again in place. For a Claude role this is a new session with a fresh context. |

The cockpit's Start, Restart and Stop do exactly this, by running `wrk`.

A new Claude session knows nothing of the old one. What a team must remember belongs in
files: the board, the findings, the reports.

## How the cockpit finds workloads

The menu shows:

- every workload that has a running session;
- every workload you have started before with `wrk up`, added with `wrk add`, or created
  or added in the cockpit (the known list);
- every file listed under `workloads` in the config file, or given with
  `run.sh --workload FILE`.

**Remove from the menu** in the cockpit, or `wrk forget`, takes a workload off this list.
The file and its folders stay. A removed file stays off the menu, also when a config file
names it, until you add it or start it again. A workload with a running session is
always shown, so stop it first.

The list, the removed files and the workload that was open last are kept in
`~/.local/state/solwrk/` (`known.json`, `menu.json`). They are the same after the
service restarts.

The cockpit reads a workload file again when the file changes. A change to a role's
prompt or tools takes effect the next time that role is started or restarted.

Next: [Prompts and boot turns](prompts.md) and [The task board](board.md).
