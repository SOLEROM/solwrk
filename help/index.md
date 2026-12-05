# solWrk manual

solWrk runs a standing team of terminals from one file. Some terminals are Claude Code
agents, some are plain shells. You describe the team in a `workload.yaml`, start it with
one command, and watch and steer it from a browser.

It has two parts. Each works without the other.

| Part | What it does |
|------|--------------|
| **`wrk`, the runner** | Reads a workload file and keeps each role in its own tmux session. It starts, stops and restarts roles, and keeps the task board. It needs no GUI. |
| **The cockpit** | This web page. It attaches to those tmux sessions: a menu of workloads and roles, live terminals that you can split and stack, and read-only views of the task board and the project's result folders. |

## The one rule

**The cockpit owns the views. tmux owns the running terminals. The runner owns start and
stop. The project owns its files.**

What follows from it:

- Closing, hiding or moving a panel never stops anything. It only detaches a view.
- Closing the browser, or stopping the cockpit, leaves every agent running.
- Only `wrk` starts and stops a role. The cockpit's Start, Restart and Stop actions call
  `wrk` for you.
- The board and the file views are read-only. The cockpit writes to your project in one
  case only: when you save a workload file in the Config view.

## Words used in this manual

| Word | Meaning |
|------|---------|
| **workload** | One team, described by one `workload.yaml`. It has a name, a working directory and a list of roles. |
| **role** | One terminal of the team: a Claude agent (`kind: claude`) or a shell (`kind: shell`). |
| **front** | One area of work. A role with `fronts` becomes one role per front, for example `wrk-gateway` and `wrk-ingest`. |
| **board** | The team's task list: an append-only file of JSON lines. |
| **state folders** | Project folders that the cockpit may show, for example findings and reports. |
| **panel** | One view in the cockpit workspace: a terminal, the board, or a state folder. |

## Where to read next

Start here:

- [Getting started](getting-started.md): install, run the demo team, open the cockpit.

How things work:

- [The cockpit](guide/cockpit.md): the left menu, panels, layouts, notifications, terminal keys.
- [Keyboard shortcuts](guide/shortcuts.md): the command palette, the default keys with
  keyboard drawings, and how to change them.
- [The Config view](guide/config-view.md): the app settings and the workload files, as
  forms or as YAML.
- [The Skills view](guide/skills-view.md): guided jobs for one agent. `new-workload`
  interviews you and writes a workload file. Nine more work on a team that exists:
  `add-role`, `plan-board`, `review-workload`, `tune-prompt`, `why-stuck`, `groom-board`,
  `triage-findings`, `status-report` and `handoff`.
- [Skills](skills/index.md): one short page per skill: what it does, how it works, and
  where in the cockpit it is wired.
- [Workloads and roles](guide/workloads.md): how a team runs, and what start and stop do.
- [Prompts and boot turns](guide/prompts.md): what an agent is told, and template variables.
- [The task board](guide/board.md): the ledger, how tasks are picked, and the fenced board.
- [How the team talks](guide/ipc.md): messages, the ledger, events, wake hints, the lock
  and recovery, and what happens when a part fails.
- [Running a team as a loop](guide/loop.md): a team that runs with nobody at the
  terminals until a goal is reached (`loop:`, `wrk loop`).
- [Running as a service](guide/service.md): the systemd unit.

Look things up:

- [The workload file](reference/workload-file.md): every key of `workload.yaml`.
- [wrk commands](reference/wrk-commands.md)
- [Configuration](reference/configuration.md): the settings files, port, token, environment
  variables, and where solWrk keeps its own files.
- [Security](reference/security.md)
- [HTTP and WebSocket API](reference/api.md)
- [Troubleshooting](reference/troubleshooting.md)
- [Editing this manual](reference/manual.md)
