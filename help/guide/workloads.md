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
claude --name <name> --permission-mode <mode> --allowedTools <tools…> [--disallowedTools <tools…>] --append-system-prompt <prompt> [--model <m>] <boot turn>
```

With the model source `local`, the same command gets the address of the local model
server in its environment, and `--model` names a model of that server. See
[Models](../reference/configuration.md#models).

The `--name` is `name_prefix` followed by the role id. Agents talk to each other by
these names, so they must be unique on the machine. If two workloads both have a `mgr`,
give one of them a `name_prefix`. `wrk up` and `wrk restart` refuse to start an agent
whose name is already used by a running role of another workload, because a message to a
name that two agents share is not delivered. The other roles are started as usual.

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

A front is only a name: the role's id becomes `<id>-<front>`, and everything else
(prompt, tools, model) is shared by the fronts of a role. To add one, put it in the list
and start the new role (`wrk up <workload> wrk-<front>`), or let the cockpit do both:
right-click one of the role's fronts in the tree and choose **Add a front to …**.
**Remove front …** in the same menu stops a front's role and takes it out of the list.
See [The cockpit](cockpit.md).

## One role more

A new role is one more entry in `roles` of the workload file, and for a Claude role a
prompt. Write it by hand (Config > Workloads in the cockpit, then `wrk check`), or let an
agent do it: **Skills › Add a role…** in the `⋯` menu of the workload spins the `add-role` skill,
which asks what the role is for, writes the entry and the prompt after your yes, and
checks the file. See [The Skills view](skills-view.md). Either way nothing is started:
start the new role with `wrk up <workload> <role>` or from its menu. The roles that are
running keep the list of team members they were started with.

## Where the team stands

`wrk status <workload>` prints the folded board and the state of each role. For a written
summary, **Skills › Status report…** in the `⋯` menu of the workload spins the
`status-report` skill. It reads the board, the findings and the reports of a period and
writes one dated report into the workload's `reports` folder: done, in progress, blocked,
what needs you, and what is next. It changes nothing else and starts no role. See
[The Skills view](skills-view.md).

## Skills for the life of a team

The **Skills** entry in the `⋯` menu of a workload holds one skill for each of these
moments. Each is one Claude session that you talk to in a terminal panel; none starts or
stops a role.

| When | Entry | What you get |
|------|-------|--------------|
| The team lacks a role | **Add a role…** | One more role in the workload file, with its prompt. |
| The board is empty, or a new goal comes up | **Plan the board…** | Tasks on the board, each with a front, a priority, its dependencies and an acceptance line. |
| Before the first start, or after changes to the file | **Review workload…** | A list of what to change in the file, the prompts and the board. Nothing is changed. |
| An agent keeps going off its rules | **Tune a prompt…** | The smallest change to that role's prompt, as a diff, written after your yes. |
| A role exited, hangs, keeps asking or does the wrong thing | **Why stuck…** | The likely cause, the evidence, and the command or the line that fixes it. |
| The board has run for a while | **Groom the board…** | Stale claims, tasks that can never be picked and malformed rows, with the correcting commands. |
| Findings pile up | **Triage findings…** | What says the same, what contradicts what, what is unfiled, and what asks for work that is not on the board. |
| You want to know where the team stands | **Status report…** | A dated report in the `reports` folder. |
| Before `wrk down` | **Handoff note…** | A dated note in the `reports` folder that each role's next session can be pointed at. |

For one role, its own menu has **Tune this role's prompt…** (Claude roles) and
**Why is this role stuck…**. See [The cockpit](cockpit.md) for the menu and
[The Skills view](skills-view.md) for what each skill reads, writes and needs.

## The whole team

`wrk up` with no role named starts the default set. To act on every role:

```
wrk up      <workload> --all     # start every role that is not running
wrk restart <workload> --all     # start again every role that has a session
wrk down    <workload> --all     # stop every role that has a session
```

The cockpit has the same three in the `⋯` menu of a workload: **Start all…**,
**Restart all…** and **Stop all…**, each behind a question that names the roles.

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
| `WRK_INSTANCE` | The role instance: a random id that is new on every start and restart of the role. A claim on a fenced board names it, and the activity hooks write it into each line. See [How the team talks](ipc.md#who-is-who). |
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
| `wrk down` | Ends the tmux session of the named roles, or of the whole workload. Files and the board stay. The terminal's history is gone, unless the workload keeps an output log (`output_log: true`, see [The workload file](../reference/workload-file.md)). |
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
