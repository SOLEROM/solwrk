# The cockpit

Start it with `./run.sh` in the solWrk folder, or as a service (see
[Running as a service](service.md)). It prints a sign-in link.

```
./run.sh [--port N] [--public] [--skip-deps] [--rebuild] [--workload FILE]...
```

| Option | Meaning |
|--------|---------|
| `--port N` | Listen on port N. The default is the number in the `.port` file (6009). |
| `--public` | Listen on every network interface, not only `127.0.0.1`. Use it on a trusted network only. See [Security](../reference/security.md). |
| `--skip-deps` | Never install or build. Fail if the build is missing. |
| `--rebuild` | Build even if the build looks current. |
| `--workload FILE` | Always show this workload file in the menu. You can repeat it. |

Without `--skip-deps`, `run.sh` installs dependencies and rebuilds when the sources are
newer than the build.

## The screen

- **Top bar.** How many roles are up or exited, the tmux socket in use, and the state of
  the link to the backend: `live`, `connecting`, or `backend unreachable`. When the
  backend is unreachable the terminals keep running; the page reconnects by itself.
- **Left menu.** One list: **Workloads** with its tree, then **Skills**, **Config** and
  **Help**.
- **Workspace.** The right side. It shows the panels of **Workloads**, or the view you
  selected in the menu.
- **Bottom bar.** Layouts for the workload that is shown.

## The left menu

**Workloads** shows the terminals. **Skills**, **Config** and **Help** each cover the
whole right side. The terminals stay attached underneath, so nothing is lost when you
switch. Clicking a role, the board or a folder in the tree returns to **Workloads**.

Config is described in [The Config view](config-view.md), Skills in
[The Skills view](skills-view.md).

- **Resize.** Drag the bar between the menu and the workspace. Double-click it to go back
  to the default width. With the bar focused, the left and right arrow keys move it.
- **Collapse.** The **Collapse** row at the bottom turns the menu into a strip of icons,
  which gives the terminals more room. Click it again to expand.

The browser remembers the width and the collapsed state.

## The workloads tree

Every workload on the menu has one row with `N/M up`. One workload is **shown** at a time:
its row is highlighted and its roles are listed under it. A workload appears by itself
once it was started with `wrk up`.

**Moving between workloads.** Click the row of another workload. The workspace on the
right is reloaded with the panels that workload had when you left it; the first time, it
gets the first layout if roles are running, else it is empty. The panels of the workload
you leave are saved first. Nothing starts or stops: a panel that closes only detaches, and
every agent keeps running in tmux. Clicking a role of another workload moves to that
workload and opens the role. Click the row of the shown workload to fold its roles.

The cockpit remembers which workload was shown and the panels of each one. They come back
after a page reload and after a restart of the service.

**Adding and removing.** The **+** in the Workloads heading creates a workload or adds a
workload file that exists (the same dialog as in [the Config view](config-view.md)), and
moves to it. The two buttons beside it expand every workload in the list, or fold them all. **Remove from the menu…** in the `⋯` menu takes a workload off the list of
this host. Its file, board and results stay on disk. A workload with running terminals
cannot be removed: stop it first. An invalid workload file has a `×` to remove it.

Each role has:

- a dot: green is **up**, yellow is **exited**, empty is **not running**;
- a mark `sh` for a shell role, and `pin` for a pinned role;
- an activity word: `active` means the terminal printed something in the last few
  seconds, `quiet` means it did not. This is taken from terminal output, not from Claude
  itself;
- a small blue square when a panel for this role is open.

Click a role to open its terminal, or to focus it if it is already open.

Right-click a role for: Open or Focus panel, Maximize / restore, Close panel, and
**Start role**, **Restart role**, **Stop role**. Right-click a workload, or click its
`⋯` button, for the layouts, **Start default roles**, **Stop the whole workload** and
**Remove from the menu**. Every start, restart and stop asks you to confirm first.

Under the roles, **flow** opens a diagram of the team, and **board** and each state folder
open read-only panels.

### A role that waits for you

When a Claude role asks for a permission, for the approval of a plan, or for a choice, it
stops until you answer. The cockpit then shows it in red:

- its row in the tree blinks red and says **needs you**; hold the pointer over it to read
  the question;
- the head of its workload shows **1 needs you**, also while another workload is shown;
- the top bar shows how many roles are waiting;
- in the flow view its box blinks red and shows the question, and the dotted line from
  you to it turns red.

Click the row or the box to open the terminal, and answer there. The red goes away within
a few seconds of your answer.

The cockpit reads this from the screen of the role: the numbered menu that Claude draws
with a `❯` cursor. It checks every role that runs, at each refresh (`poll_ms`). Shell
roles are not checked. A later Claude version that draws its questions in another way
would not be recognised until the pattern in `shared/src/attention.ts` is updated.

**Other terminals** lists every other session on the solWrk tmux socket, and sessions on
the extra sockets named in the config file. The **+** in its heading starts a shell in a
new tmux session (`sh-1`, `sh-2`, …, in your home folder) and opens its panel. The `⋯` of a row (or a right click) has
**Close panel**, which only detaches the panel and leaves the session running, and
**Remove terminal…**, which ends the tmux session and the program in it after you confirm.
A role is never removed this way: stop it from its own menu.

A workload file with a mistake is shown as **invalid workload file**, with the file,
line and reason.

## Panels

- Drag a tab to split the workspace or to stack panels as tabs.
- Closing a panel only detaches. The role keeps running.
- A role that is not running shows a placeholder with **Start role**.
- A role that exited shows that it exited; restart it from its right-click menu.
- **Board** panel: the folded task list as a table. Click a row to see all its fields.
  It updates when the board file changes.
- **Flow** panel: one diagram of the workload. See [The flow view](#the-flow-view) below.
- **Files** panel: the files of one state folder, and the selected file. Markdown is
  rendered with no scripts, no images and no working links.

## The flow view

**flow**, under the roles of a workload, draws how the team is wired:

- a box for you, for each role, for the board and for each state folder;
- a line for each link between them. Hold the pointer over a line to read why it is drawn.

| Line | Meaning |
|---|---|
| solid blue | **message**: the prompt of one agent shows a `SendMessage` to the other |
| thin grey-blue | **knows of**: the prompt names the other agent, but shows no message to it |
| dashed yellow | **board**: the role appends rows with `wrk task`, or reads them with `wrk status` or `wrk next` |
| dashed purple | **files**: the prompt points the role at that state folder. The arrow points only to the role if the role has no tool that writes |
| dotted | **you type**: the roles you talk to in their panels (the pinned roles, the manager, the library roles `mgr` and `ask`, any agent no peer messages) and the shells |
| thick, moving | **in use now**: see below |

Each box also shows what is known now: whether the role runs, is working or waits for you, the tasks it
owns on the board, the number of tasks per status, the number of files in a folder and
when it last changed. The diagram updates when a role starts or stops and when the board
or a folder changes.

solWrk does not carry the agents' messages. They go through Claude's own `SendMessage`,
so the diagram cannot show a single message. Two things are drawn as **in use now**:

- a message line between the role that keeps the board and a role that owns a `claimed`
  task: that dispatch is in hand;
- the lines of the board or of a folder that was written in the last 20 seconds. solWrk
  knows that it changed, not which role wrote it.

The links are read from what each role is told: its prompt, its boot turn and its tools.
A role with a prompt of your own gets its links the same way, so name the peers and the
folders in the prompt as the agent should use them.

Click a box to open the panel of that role, board or folder beside the diagram. Hold the
pointer over a box to see only its links.

## Layouts

The bottom bar has the layouts of the selected workload. If the workload file declares
`presets`, those are shown; otherwise the four built-in ones are.

| Layout | What it opens |
|--------|---------------|
| `mgr-wide` | The lead role large on the left; up to three other roles stacked on the right; the rest as tabs. |
| `grid` | Pinned roles in the left column; the front roles in a grid to the right. |
| `all` | Every running role in one grid. |
| `knowledge` | The lead role, the board, and the state folders. |

The lead role is the first role with `pin: true`, or the first role of the workload.

**Save layout** stores the current arrangement for this workload. **Load saved** brings
it back. The arrangement you last had is also saved automatically and restored when you
reload the page.

## Keys in a terminal

- The mouse wheel scrolls the tmux history (50 000 lines per role).
- Hold **Shift** and drag to select text.
- The tmux prefix is the default, **Ctrl-b**. `Ctrl-b d` detaches when you are attached
  from a normal terminal with `wrk attach`.
- The size of a terminal follows the client that used it last. If you attach to the same
  role from two places, the newest one sets the size.

Next: [Workloads and roles](workloads.md).
