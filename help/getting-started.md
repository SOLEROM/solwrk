# Getting started

## What you need

- Node 20 or newer (22 is recommended) and npm.
- tmux 3.2 or newer.
- `flock`, which is part of util-linux and present on nearly every Linux. The board and
  the start and stop of roles lock with it.
- The `claude` command, for Claude roles. Shell roles work without it.

## Install

Run these in the solWrk folder:

```
./install.sh          # check the tools, install dependencies, build, link `wrk` into ~/.local/bin
./install.sh --test   # the same, then run the tests (no real agent is started)
```

Other options: `--no-link` does not link `wrk`; `--bin-dir DIR` links it somewhere else.

The folder is self-contained. To use it on another machine, copy it there without
`node_modules/`, `dist/` and `frontend/dist/`, and run `./install.sh` again.

## Run the demo team

The demo is the smallest team: one manager, one worker and one plain shell. Its three
tasks only read small sample files, so a full run is cheap and harmless. Its board is
[fenced](guide/board.md#a-fenced-board), so a fourth pane, `recon`, runs
`wrk reconcile --watch`: no Claude, only the recovery pass of the board once a minute.

```
wrk check workloads/demo/workload.yaml    # validate the file and print what it expands to
wrk up    workloads/demo/workload.yaml    # start the team (two real Claude sessions and two shells)
./run.sh                                  # start the cockpit and print the sign-in link
```

Open the printed link in a browser. The link signs the browser in. Treat it like a
password, because it gives access to live terminals.

In the cockpit:

1. **demo** is in the left menu, under **Workloads**. Click a role to open its terminal.
2. Type `go` in the manager's terminal. The manager gives the three tasks to the worker,
   one at a time.
3. Open **board** under the workload to watch the tasks change state.
4. Open **findings** and **reports** to read the results.

When you are done:

```
wrk down demo         # stop the team; its files and the board stay
```

Stop the cockpit with Ctrl-C in the terminal that runs `./run.sh`. The team does not
stop with it.

## Your own team

1. Copy `workloads/demo/` to a folder in your project, or write a `workload.yaml` there.
   The keys are listed in [The workload file](reference/workload-file.md).
2. Run `wrk check path/to/workload.yaml` until it prints `ok`.
3. Run `wrk up path/to/workload.yaml`. The workload appears in the cockpit by itself.

Two more examples are in `workloads/`: `orchard`, a larger team with a manager, a scribe,
an explainer and one worker per front, and `docs-km`, a team with a different board field.

Next: [The cockpit](guide/cockpit.md) and [Workloads and roles](guide/workloads.md).
