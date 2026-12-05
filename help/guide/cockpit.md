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

- **Top bar.** From left to right:
  - `project / workload` for the workload that is shown. The project is the name of the
    workload's root folder; a workload file has no project field. Hold the pointer over
    it to read the workload file and the root.
  - How many roles of that workload are up, for example `6 of 7 roles up · 1 exited`.
    While no workload is shown, the roles of all workloads are counted together.
  - **notify: off / on / title only**: the switch for notifications. See "Notifications"
    below.
  - The tmux socket in use.
  - The address this page is served from, and `signed in` or `signed out`: whether this
    browser holds the access token for that address.
  - The state of the link to the backend: `live`, `connecting`, or `backend unreachable`.
    When the backend is unreachable the terminals keep running; the page reconnects by
    itself.

  In a narrow window the breadcrumb is cut short, and the socket, the address and the
  counts are left out, in this order.
- **Left menu.** One list: **Workloads** with its tree, then **Skills**, **Config** and
  **Help**.
- **Workspace.** The right side. It shows the panels of **Workloads**, or the view you
  selected in the menu.
- **Bottom bar.** Layouts for the workload that is shown: the built-in ones (with a dot
  where you put an arrangement of your own in its place), then the ones you saved under
  a name. At the right, **Save layout…** and two small texts:
  whether the arrangement of the panels is saved, and `input → focused panel only`.
  Between them, the keys of the command palette.

## Without the mouse

**Ctrl+Shift+K** opens the **command palette**: type a part of a command, a role or a
layout, and press Enter. **Ctrl+Shift+O** lists the roles only, to jump to one by its
name. A few more shortcuts act at once: next and previous panel (**Ctrl+Shift+→** and
**Ctrl+Shift+←**), maximize (**Ctrl+Shift+M**), hide (**Ctrl+Shift+H**), find in the
terminal (**Ctrl+Shift+F**) and the board (**Ctrl+Shift+G**). They work while a terminal
has the focus and take nothing from the program in it.

[Keyboard shortcuts](shortcuts.md) has the keyboard drawings, every command, the reasons
for the defaults, and how to change them under **Config › Keyboard shortcuts**.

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

Every workload on the menu has one row. Beside its name it says how many roles run, such
as `3/8 up`, or shows a `stopped` badge when no role has a terminal. A workload where
nothing is up but a role has exited still shows `0/8 up`: the exited terminal is there
until you stop or restart the role. One workload is **shown** at a time:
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
- an activity word or badge, described under "Activity" below;
- a small blue square when a panel for this role is open; an empty blue square and the
  mark `hidden` when its panel is hidden (see [Hide and close](#hide-and-close)).

Click a role to open its terminal, or to focus it if it is already open. A click on a
hidden role shows its panel again where it was.

### Activity

What a running role shows depends on whether its workload has **activity hooks**
(`activity_hooks: true` in [the workload file](../reference/workload-file.md), or
**Activity hooks** in the Config view).

With activity hooks, each agent reports its own state, and the tree shows a badge:

| Badge | Meaning |
|-------|---------|
| `working` | The agent is in a turn: it got a prompt from you or a message from a peer, and has not finished. |
| `idle` | The agent finished its turn and waits for a prompt or a message. |
| `needs you` (red, blinking) | The agent waits for your answer: a permission, a plan approval or a question. An agent that an API error stopped is not shown this way (see `API error`). |
| `API error` (amber, not blinking) | An API error stopped the agent: its turn ended and it will not reply. Nothing waits for your answer. Hold the pointer over the role to read the error and whether the manager was told (it then decides). The badge goes when the agent starts its next turn or is restarted. It is not counted in "waiting for you" and sends no notification. If no manager could be told (it is not running, the workload has none, or the manager itself failed), the tooltip says so: send the agent a new prompt, restart it, or leave it. See [When an agent stops on an API error](../reference/workload-file.md#when-an-agent-stops-on-an-api-error). |

Without activity hooks, and for shell roles, the tree shows a plain word taken from
terminal output: `active` means the terminal printed something in the last few seconds,
`quiet` means it did not. A thinking agent and a spinner both count as `active`, so this
is a hint, not a state. `needs you` still appears, read from the screen.

Hover over a role to see which of the two it is. The Flow view uses the same words.

A change to activity hooks applies to a role when it is next started or restarted.
One case is a guess: when you stop a turn with Esc, Claude sends no signal, so the cockpit
shows `idle` once the terminal has stood still for 15 seconds.

Right-click a role for: Open, Focus or Show panel, **Hide panel**, Maximize / restore, Close panel,
**Copy attach command**, **Copy screen**, **Find in history**, **Open output log**, **Delete output log**, **Start role**, **Restart role**, **Stop role**, and the two skill entries
**Tune this role's prompt…** (Claude roles) and **Why is this role stuck…**. A role that is one front of a worker role also has
**Add a front to …** and **Remove front …** (see below). Right-click a workload, or click its
`⋯` button, for the layouts, **Start all**, **Restart all**, **Stop all**, **Refresh**, the **Skills** submenu
and **Remove from the menu**. Every start, restart and stop asks you to confirm first.

The `⟳` button beside the `⋯` of a workload is **Refresh**. The cockpit follows the workload
file, the tmux sessions, the board and the state folders by itself; Refresh is for the case
that it missed something, for example a file that was put back with its old timestamp or a
folder on a network drive. It reads the workload file and the sessions again, sets the
watches on the board and the state folders anew, and makes every open panel of the workload
(config, roles, flow, board, files) load its content again. It starts and stops nothing and
writes nothing. A change in the config panel that you have not saved is dropped when the file
on disk differs from the one it was based on.

### The whole team at once

The three entries in a workload's `⋯` menu act on every role they apply to:

| Entry | What it does |
|-------|--------------|
| **Start all…** | Starts every role that is not running, also the ones outside the default set. A role that is up is left alone; one whose program exited is started again in its session. |
| **Restart all…** | Kills the program of every role that has a session, running or exited, and starts it again in the same session. A role that is not running stays so. |
| **Stop all…** | Ends the tmux session of every role that has one. |
| **Start default roles…** | Shown only when a role is outside the default set (`default_up`): starts the default set, as `wrk up` does. |

Each one asks first. The question names the workload, says how many roles are affected
and lists them. Restart and stop end running agent sessions: a Claude role loses its
conversation context, while files and the board stay. An entry with nothing to do is greyed.
A pinned role (`pin`) is treated like any other: `pin` is about its place in a layout only.

While the action runs, the workload shows a mark such as `restarting 2/5` in the tree, in
every browser, and its team entries are greyed. At the end a short note says how many
roles were done. If a role failed, a dialog lists every role with what happened to it, the
failed ones in red; the others were still done. Only one such action runs per workload at
a time: a second one, from any browser, is refused with a note and changes nothing.

A stop or a restart from here does not count as "exited" for the
notifications (see "Notifications" below): only a role that ends by itself does.

From a shell the same three are `wrk up --all`, `wrk restart --all` and `wrk down --all`.

### Add or remove a front

A worker role with `fronts` in the workload file runs once per front
(see [Workloads and roles](workloads.md)). To give it one front more without editing the
file, right-click any of its roles and choose **Add a front to …**. The dialog asks for:

- **Name of the front**: letters, digits, `-` and `_`, at most 24 characters, not a front
  the role already has (capitals do not make a new name), and short enough that the role
  id `<role>-<front>` stays within 40 characters. The dialog says at once why a name
  cannot be used.
- **In the default set**: on by default. Off keeps the new role out of what `wrk up`
  starts when no role is named.

**Add and start** writes the front to `fronts` in the workload file, then starts the new
role and opens its panel. The file is written the way the Config view saves it: the
result must load as a workload, the file is replaced in one step, and nothing is written
if the file changed on disk in that moment. Comments and the rest of the file stay as they
are when `fronts` stands on one line (`fronts: [a, b]`); a list written over several lines
is written anew through the YAML document, which keeps the comments but not their columns.
The new role has the prompt, tools and other settings of the role, and is logged like any
other when `output_log` is on.

If the file was written but the role did not start, a red note says so and gives the
runner's reason. The front is then in the file, the file is valid, and the role is in the
tree as "not running": start it from its menu once the cause is gone, or remove the front.
If the name is refused or the file cannot be written, nothing is changed and the dialog
stays open with the reason.

Agents that are already running keep the list of fronts and workers they were started
with. Restart the manager if it must know the new worker.

**Remove front …** asks first, then stops that front's role and takes the front out of
`fronts` (and out of `default_up`). If the role cannot be stopped, the file is not
changed. Board tasks for the front, its files and its output log stay on disk. The last
front of a role cannot be removed here; change the role itself in the Config view.

An unsaved text of the same workload file in the Config view is not lost by either
action: its next save is refused as changed elsewhere, as with any other outside change.

### Skills for a workload

The `⋯` menu of a workload has the entry **Skills**. It opens a submenu beside it with
one entry per skill that works on a workload, in the order of a team's life:

| Entry | What the skill does |
|-------|---------------------|
| **Add a role…** | `add-role`: asks a few questions, then adds one role to the workload file, after your yes. For what a front cannot be: a scribe, a read-only explainer, a shell with a command, a second kind of worker. |
| **Plan the board…** | `plan-board`: turns an objective into board tasks, shown as a table and appended after your yes. |
| **Review workload…** | `review-workload`: lists what to change in the workload file, the prompts and the board, ordered by severity. It changes nothing. |
| **Tune a prompt…** | `tune-prompt`: improves the prompt of one Claude role from what the role did, as a diff, written after your yes. |
| **Why stuck…** | `why-stuck`: explains one role that exited, hangs, keeps asking or does the wrong thing. It changes nothing. |
| **Groom the board…** | `groom-board`: reports stale claims, tasks that can never be picked and malformed rows, with the command that corrects each. |
| **Triage findings…** | `triage-findings`: groups the findings, lists contradictions and what is unfiled, and names work that is not on the board. |
| **Status report…** | `status-report`: writes one dated report `status-YYYY-MM-DD.md` into the workload's `reports` folder. |
| **Handoff note…** | `handoff`: writes one dated note `handoff-YYYY-MM-DD.md` for the Claude roles into the `reports` folder, after your yes. |

An entry spins its skill for this workload and opens the skill's terminal as a panel: an
agent that you talk to there. No skill starts or stops a role. The command palette has a
command of the same name for each entry, for the workload that is shown. What each skill
reads, writes and needs, and its parameters, are in [The Skills view](skills-view.md).

The submenu opens when the pointer is on **Skills**, or on a click. From the keyboard,
Enter or the Right arrow on **Skills** opens it and puts the focus on its first entry;
Tab moves on, Enter starts the skill, the Left arrow goes back, and Esc closes the menu.

The menu of a role has two of the skills for that role: **Tune this role's prompt…** on a
Claude role, and **Why is this role stuck…** on any role. They spin the same skills with
the role filled in. For one front of a worker role, the prompt is the one all its fronts
share.

| What you see | Why |
|--------------|-----|
| The terminal opens, with a note such as "add-role started for …" | The skill was started with this workload's folder. |
| The terminal opens, with a red note such as "add-role is running already, possibly for another workload" | A skill has one session, and it runs. Nothing was started. Stop it in the Skills view, then choose the entry again. |
| A red note, no terminal | The skill is missing from `skills/` or its `SKILL.md` does not load, or the runner could not start it. The note gives the reason; the Skills view shows the file. |

Each skill has its own session, so one that runs does not hold back another. An entry
stays in the menu when the workload lacks what its skill needs (a board for
**Plan the board…** and **Groom the board…**, a findings folder for
**Triage findings…**): the skill then says what is missing, and stops.

When `add-role` has written a role, the tree shows it as "not running". Start it from its
menu. A report or a note that a skill wrote appears under **reports** in the tree.

**Copy attach command** puts `wrk attach <workload> <role>` on the clipboard: paste it into
a normal terminal on this host to attach there (detach with `Ctrl-b d`). A short note
confirms the copy. On a plain-HTTP address (`--public`) some browsers refuse the clipboard;
the cockpit then shows the command in a small dialog so you can copy it by hand. The
command names the workload, so it works from any directory once the workload was started
or added; the role has to be running for the attach itself.

**Copy screen** puts the text that the role's panel shows right now on the clipboard, with
nothing to hold or drag. The panel has to be open. Scroll back with the wheel first to copy
an older part. "Other terminals" have the same entry.

**Find in history** opens the find bar of the role's panel; see
[Find in a terminal](#find-in-a-terminal). "Other terminals" have the same entry.

Under the roles, **flow** opens a diagram of the team, **roles** shows how each role is
defined, and **board** and each state folder open read-only panels. The panels of the state folders open as tabs of one group, so
findings, reports and a diary sit side by side as tabs.
The board panel can be sorted, filtered and searched; see
[The task board](board.md#sort-filter-and-search).

In a state folder's panel, drag the bar between the file list and the file to change their
widths; a double-click on it puts it back. **−** and **+** above the file change the size of
its text (10 to 24 px), **reset** goes back to 14 px. Both hold for the panel while it is open.

In a workload with a `scribe` role, the findings row says how many findings wait for the
scribe, for example **findings (3 unfiled)**. See "Findings" below.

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

### Notifications

The cockpit can tell you about a role while you look at another tab or window. Click
**notify: off** in the top bar to turn it on. It is off until you do, and the choice is
remembered in this browser, for this address.

While it is on and the cockpit tab is in the background (another tab is shown, or another
window has the keyboard), two things happen:

| What happens | What you get |
|--------------|--------------|
| A role starts to need you | A browser notification `mgr needs you · demo` with the question, and a count in the tab title: `(1) solWrk cockpit`. |
| A running role exits | A browser notification `worker exited (status 1) · demo`, and the count goes up by one. |

Click a notification to come back to the cockpit with that role's panel open. The count
and the notifications that are still shown go away when you return to the tab. There is
no sound.

Only a change is told, and only once:

- Nothing is told while you look at the cockpit; the tree and the top bar show it then.
- Nothing is told for what the page finds when it loads, or for a role that keeps waiting.
  A role that you answered and that asks again is told again.
- A role that you stop (**Stop role…**, `wrk down`) or restart is not told as exited. A
  stop ends the tmux session, so the role is `not running`, not `exited`.
- A shell role cannot need you, but it is told when it exits.

"Needs you" is the same sign as the red row in the tree: Claude's own report in a workload
with `activity_hooks: true`, and the question read from the screen in every workload.

The browser asks for its permission the first time you turn the switch on, never before.
The switch then reads one of:

| The switch | Meaning |
|------------|---------|
| `notify: on` | Browser notifications and the count in the tab title. |
| `notify: title only` (yellow) | Only the count in the tab title. Hold the pointer over the switch to read why. |

`title only` has three causes:

- **The address is plain HTTP.** Browsers show notifications only on `https` and on
  `127.0.0.1` or `localhost`. A cockpit opened by a network address (`--public`) can
  only mark the tab title. Through an SSH tunnel the address is `127.0.0.1`, and
  notifications work.
- **The browser blocks them for this address.** You, or a browser setting, refused the
  permission. Allow notifications in the site settings (the icon left of the address),
  then turn the switch off and on.
- **The browser has no notifications**, or was not asked yet: turn the switch off and on.

The operating system can also hold notifications back (a "do not disturb" mode); the
cockpit cannot see that.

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
- Closing a panel only detaches. The role keeps running. Hiding a panel does the same and
  also remembers its place; see [Hide and close](#hide-and-close).
- A role that is not running shows a placeholder with **Start role** and **Hide panel**,
  and **Open output log** if the role has a log; see [The output log](#the-output-log).
- A role that exited keeps its last screen in the panel. A line below the terminal says
  `Exited (status N) — the session is kept so you can read the last screen`, with
  **Restart role…**: the same action, with the same question, as in the role's right-click
  menu. The line goes away by itself when the role runs again.
- **Board** panel: the folded task list as a table. Click a row to see all its fields.
  It updates when the board file changes.
- **Flow** panel: one diagram of the workload. See [The flow view](#the-flow-view) below.
- **Roles** panel: the definition of every role. See [The roles view](#the-roles-view) below.
- **Files** panel: the files of one state folder, and the selected file. Markdown is
  rendered with no scripts, no images and no working links. The box at the top searches
  every state folder of the workload; see [Search the state folders](#search-the-state-folders).

### Findings

The files panel of the `findings` folder shows two more facts. Both are read from what the
roles already do; nothing extra is stored.

| Shown | Where it comes from |
|-------|---------------------|
| **written by** `<role>` | The `owner` of the finding's task on the board. The task is the one whose `result` names the file, or else the one whose id starts the file name (`t002-notes.md` belongs to task `t002`). The manager records the owner when it hands a task out. Without a board, or for a file that matches no task, nothing is shown. |
| **not yet filed by** / **filed by** `<scribe>` | Whether the file is in the `_filed` folder inside the findings folder. The scribe moves a finding there once it has put its content into the project's knowledge. |

A finding that is not yet filed has the mark `unfiled` in the list, and the head of the
list gives the count. Filed findings come last, in grey. The line under a file's path
reads, for example, `written by wrk-gateway · not yet filed by scribe`.

Filing is shown only in a workload that has a role with the id `scribe`. In any other
workload nobody files, so the panel shows only who wrote each finding.

### Search the state folders

The box **Search all state folders**, at the top of every files panel, finds a word or a
phrase in all findings, reports and other state files of the workload, whichever folder
the panel shows. The filed findings in `_filed` are searched too.

- Type at least 2 characters. The search runs when you stop typing for a moment; **Enter**
  runs it at once. **Esc**, or the **Files** button, clears it and brings the file list back.
- Case is ignored. The text is taken as it is: a `.` or a `*` finds only itself, and a
  phrase must be on one line.
- The results take the place of the file list: a count (`6 matching lines in 4 files`),
  then one group per state folder, and under each file its matching lines with the line
  number and the found text marked. A long line is shown as a part around the first hit.
- A click on a line opens that file at that line. The file is then shown as source with
  line numbers, also a Markdown file, and the line is marked. **Show rendered** (or
  **Hide line numbers**) goes back to the usual view. A result of another folder opens
  that folder's panel; the search and its results are the same in every files panel of
  the workload.
- When no line matches, the panel says so and names the folders it searched. When the
  backend cannot search, it shows the error with **Try again**.
- The results follow the files: when a state folder changes, the search runs again.

The search has limits, and a yellow note under the count names each one that was reached:

| Limit | Value |
|-------|-------|
| Text searched for | 2 to 200 characters of one line |
| Matching lines shown | 200 in all, 20 of one file (the count then reads `200+`) |
| Files read | 1000, and 16 MB of text in all |
| One file | 512 kB; a larger file is not searched |
| Files of one folder | the 500 the files panel lists, folders 6 levels deep |

Files that are not text, hidden files and symbolic links are not searched. The note also
says how many files were left out for their size or because they are not text.

This is not [Find in a terminal](#find-in-a-terminal), which searches what a role printed.

## The output log

After a role is stopped, its terminal and its history are gone. A workload with
`output_log: true` in [its file](../reference/workload-file.md) keeps what each role
prints in a file of the solWrk state folder. It is off unless the file turns it on, and
the log holds everything that appeared in the terminal, secrets included: read
[Security](../reference/security.md) first.

- **You see who is logged.** A role whose output is being written carries a `log` mark in
  the tree, and its tooltip says so. The workload shows a `log` badge: solid while a role
  is being logged, dashed when the option is on but no role is logged yet. The marks
  follow what tmux does, so a role that still runs from before a change of the file shows
  the truth, not the file.
- **Open output log** in the role's right-click menu opens a read-only panel
  `log · <role>`. The same button is on the placeholder of a role that is not running and
  on the line below a role that exited, when the role has a log. This works after
  `wrk down`.
- **The panel** replays the log into a terminal view that takes no input, so colours and
  line drawing look as they did. It shows the newest 1 MB; **Show more** reads up to 8 MB.
  The head says how much of the log is shown, when it was last written, and whether it is
  **being written** now. The view is not live: **Reload** reads it again, and it reads
  again by itself when the role starts or stops. Each start of the role is a line
  `--- solWrk: <role> started <time> ---`.
- **A full-screen program** (an editor, a pager, Claude's own screen) drew for the size its
  terminal had then. Replayed in a panel of another size it can look out of place; plain
  output of commands is not affected.
- **Delete log…** in the panel, or **Delete output log…** in the role's menu, removes the
  log after a question. The log of a role that is being logged starts again, empty.
- **The size** is capped per role by `output_log_max_kb`; at the limit the oldest output is
  dropped. Turning the option on or off is done in the Config view (Workload → Output
  log) and takes effect when a role is next started or restarted.

## The flow view

**flow**, under the roles of a workload, draws how the team is wired:

- a box for you, for each role, for the board and for each state folder;
- a line for each link between them. Hold the pointer over a line to read why it is drawn.

**−** and **+** at the right of the legend make the diagram smaller or larger (30% to 300%);
a click on the percentage puts it back to 100%.

| Line | Meaning |
|---|---|
| solid blue | **message**: the prompt of one agent shows a `SendMessage` to the other |
| thin grey-blue | **knows of**: the prompt names the other agent, but shows no message to it |
| dashed yellow | **board**: the role appends rows with `wrk task` or a command of a fenced board (`wrk claim`, `complete`, `fail`, `release`, `cancel`, `reopen`), or reads them with `wrk status` or `wrk next` |
| dashed purple | **files**: the prompt points the role at that state folder. The arrow points only to the role if the role has no tool that writes |
| dotted | **you type**: the roles you talk to in their panels (the pinned roles, the manager, the library roles `mgr` and `ask`, any agent no peer messages) and the shells |
| thick, moving | **in use now**: see below |

Each box also shows what is known now: whether the role runs, is working or waits for you, the tasks it
owns on the board, the number of tasks per status, the number of files in a folder and
when it last changed. The diagram updates when a role starts or stops and when the board
or a folder changes.

solWrk does not carry the agents' messages. They go through Claude's own `SendMessage`,
so the diagram cannot show a single message. What solWrk does keep, on a fenced board, are
the events a role must hear about; see [How the team talks](ipc.md). Two things are drawn as **in use now**:

- a message line between the role that keeps the board and a role that owns a `claimed`
  task: that dispatch is in hand;
- the lines of the board or of a folder that was written in the last 20 seconds. solWrk
  knows that it changed, not which role wrote it.

The links are read from what each role is told: its prompt, its boot turn and its tools.
A role with a prompt of your own gets its links the same way, so name the peers and the
folders in the prompt as the agent should use them.

Click a box to open the panel of that role, board or folder beside the diagram. Hold the
pointer over a box to see only its links.

## The roles view

**roles**, under the roles of a workload, shows how each role is defined: what you set
under Roles in the Config view, read back in one place. The palette has it as **Open the
roles view**. The panel is read-only.

At the top, a table has one line per role, to compare them: kind, the name it runs as,
permission mode, model, tools, prompt and boot turn. Click a line to go to that role's
card.

Below, each role has a card:

| Part | What it shows |
|---|---|
| Head | The role id, whether it is a Claude agent or a shell, **pin**, **not in the default start** (`default_up: false`), whether it runs now, and **Open panel**. |
| Runs as | The agent's name, `name_prefix` included: the name its peers send messages to. For a shell role: its `command`, or a login shell. |
| Permission mode, Model, Tools | The values in force. A value the role does not set comes from `defaults`. Without a `model`, Claude uses its own default. A local model is marked as such, and its command line in the role's card starts with the address of the local model server. |
| Front | For a role with `fronts`: one card per front, each with its own name. |
| Boot turn | The first turn the role gets, with the variables filled in, and where it comes from: the role library, a file, or the workload file itself. |
| Prompt | The role's prompt with the variables filled in, and its source. **Show** opens it; **Show all prompts** in the head opens every one. |
| Started with | The command line `wrk` uses for the role. The long texts are named (`<prompt>`, `<boot turn>`, `<activity hooks>`), not repeated. |

The view shows what the workload file says now. A role that is running keeps what it was
started with until it is restarted. The view reads the file again when the roles of the
workload change; after a change to a prompt file only, click **Reload**. **Edit in
Config** opens the workload file in the Config view.

## Hide and close

Both take a role's panel out of the workspace, and both only detach: the role keeps
running in tmux and nothing is started or stopped. The difference is what the cockpit
remembers.

| | Close | Hide |
|---|---|---|
| How | The `×` of the tab, or **Close panel** in the role's right-click menu. | **Hide panel** in the role's right-click menu, or the **Hide panel** button of a role that is not running. |
| The role in the tree | No mark: it has no panel. | The mark `hidden` and an empty blue square. |
| Opening it again | A click on the role opens a new panel in the usual place of a new panel. | A click on the role, or **Show panel** in its menu, puts the panel back where it was. |

"Where it was" means: among the same tabs, at the same position, if one of those tabs is
still open; otherwise in its own cell beside the neighbour it had, with the share of the
room it had. Hiding and showing one panel gives back exactly the arrangement from before.
If you rearranged the workspace while the panel was hidden, it goes beside the nearest old
neighbour that is still open. If none is left, it opens in the usual place of a new panel.

The hidden panels belong to the arrangement of the workload:

- They are saved with it, so they stay hidden, with their places, over a page reload and
  when you go to another workload and come back.
- A layout you save under a name stores them too, and applying it brings them back as
  hidden, with their places.
- A built-in layout from the bottom bar or the workload menu is a new arrangement: it
  clears the list. A role that the layout does not show then simply has no panel.
- A hidden role that a layout, the flow view or anything else opens is no longer hidden.

Only role panels can be hidden. The board, flow, roles and files panels and the other terminals
have close only.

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

The arrangement you last had is saved automatically, a moment after each change, and
restored when you reload the page. To keep an arrangement and come back to it later, save
it under a name.

### Your own layouts

You can save up to 30 layouts per workload, each under a name of your own. They are
stored by the cockpit on this machine, so every browser that opens this cockpit sees
them. A layout holds the arrangement of the panels and the hidden panels with their
places. Saving, applying, renaming or deleting one starts and stops nothing.

Your layouts have buttons on the bottom bar, after the built-in ones and a thin line. The
bar shows at most four of them, fewer in a narrow window or with long names; **+N more…**
and **Manage (N)…** open the list with all of them.

| To | Do this |
|----|---------|
| Save the current arrangement | **Save layout…**, type a name, **Save as new**. |
| Save the current arrangement over a layout that exists | **Save layout…**, click its button in the row **Save over** under the name field (the built-in ones first, then yours), then confirm. Typing its name does the same. |
| Apply a layout | Click its button on the bar, or **Apply** in the list. |
| Replace a layout with the current arrangement | **Replace** on its row in the list, then **Replace** again to confirm. Typing its name into the save field leads to the same question. |
| Rename a layout | **Rename** on its row, type the new name, Enter. |
| Delete a layout | **Delete** on its row, then **Delete** again to confirm. It cannot be brought back. |
| Change the order of the layouts | **▲** or **▼** on its row in the list moves it one place. The buttons on the bar follow the order of the list. |
| Close every panel | **Clear all** on the bottom bar. It starts and stops nothing: the roles keep running and open again from the tree. |

A right-click on a layout's button on the bar offers the same actions for that layout.

Rules for a name:

- 1 to 40 characters. Blanks at the ends are dropped and several blanks in a row count
  as one.
- No two layouts of one workload have the same name; `Review` and `review` count as the
  same.
- The name of a built-in layout on the bar is allowed when you save, and has a meaning
  of its own: see [Replace a built-in layout](#replace-a-built-in-layout). A rename to
  such a name is refused.

A name that breaks a rule is said so under the field, and the button stays off. Saving
never overwrites a layout silently: an existing name is only replaced after you confirm.

### Replace a built-in layout

A built-in layout, such as **Manager focus**, can be replaced by an arrangement of your
own, for one workload. Its button stays where it is on the bar, gets a small dot, and
from then on applies what you saved.

| To | Do this |
|----|---------|
| Put the current arrangement in place of a built-in layout | Right-click its button, **Replace with the current arrangement…**, then **Replace**. Or **Save layout…**, type the built-in layout's name, **Replace built-in "…"…**, then **Replace**. |
| Save a newer arrangement over yours | Right-click the button, **Replace with the current arrangement…**, then **Replace** on its row. |
| See the built-in arrangement once | Right-click the button, **Apply the built-in layout**. The workload's menu in the tree also applies the built-in ones. |
| Bring the built-in layout back | Right-click the button, **Bring the built-in back…**, then **Delete**. Renaming your layout in the list does the same and keeps your arrangement under the new name. |

Things to know:

- Your layout is listed under **Manage (N)…** with the mark `replaces built-in`, and
  counts toward the 30. It has no second button among your own layouts.
- The workload file is not changed. The replacement is stored with your other layouts.
- The command palette and the shortcuts "Layout 1 to 4" follow the bar: they apply your
  layout where you replaced a built-in one.
- A built-in layout is computed from the roles each time; yours is the arrangement as
  you saved it. After you add or remove a role in the workload file, save it again.
- If `presets` in the workload file later drops or renames that built-in layout, your
  layout stays, as an ordinary named layout with a button of its own.

If a layout cannot be applied, a message says why and the panels stay as they were. If
the list cannot be loaded, the bar shows **Layouts not loaded · retry**; hold the pointer
over it for the reason.

**The layout from before.** Earlier versions had one saved layout per workload ("Save
layout" / "Load saved"). It is kept: it appears as a layout named `Saved layout`, which
you can rename or delete like any other.

### The save state

The text at the right of the bottom bar tells how the last save ended, the automatic one
or the save of a named layout:

| Text | Meaning |
|------|---------|
| (none) | Nothing was saved yet since this workload was shown. |
| `saving layout…` | The arrangement changed and is not stored yet. |
| `layout saved` | The last save worked. It stays until the next change. |
| `layout not saved` | The last save failed, for example because the backend is unreachable. The next change tries again. |

Hold the pointer over the text for the time of the save, or the reason it failed. After
you saved or replaced a named layout, it also names that layout. The text is about the
last save only: after the next change of the arrangement it is about the automatic save
again, and the named layout still holds what you stored.

`input → focused panel only` is always shown: each panel has its own connection to one
tmux session, so what you type goes to the terminal of the panel that has the focus and
never to several at once.

## Keys in a terminal

- The mouse wheel scrolls the tmux history (50 000 lines per role).
- Drag to select text. The selection is copied to the clipboard when you release the mouse
  button, and a short note confirms it. A double click selects a word, a triple click a
  line. tmux makes this selection, so it can run past the edge of the screen: drag to the
  top or the bottom and the history scrolls. The marking goes away at the release; the
  text is on the clipboard.
- A click with the **middle button** pastes the text you last selected this way, in any
  terminal of the cockpit. tmux keeps that text, not the browser: text copied in another
  program is pasted with **Ctrl+Shift+V**.
- Hold **Shift** and drag for the selection of the browser's terminal instead. It stays
  marked, takes only what the screen shows, and is copied at the release too (the middle
  button does not paste it). Use it when the program in the terminal takes the mouse for
  itself, which a plain drag then goes to. **Copy screen** in the role's menu copies with
  no drag at all.
- Click a web address (`http://…` or `https://…`) to open it in a new browser tab. It is
  underlined while the pointer is over it. No key is needed. A click with Shift held, a
  drag, and the right button do not open it. Only `http` and `https` addresses open.
- **Ctrl+Shift+F** opens the find bar of the panel; see [Find in a terminal](#find-in-a-terminal).
  Plain Ctrl+F still goes to the program.
- The other shortcuts of the cockpit are Ctrl+Shift combos too, and are taken before the
  terminal sees them; every other key goes to the program as it is. The list, and how to
  change it, is in [Keyboard shortcuts](shortcuts.md).
- The tmux prefix is the default, **Ctrl-b**. `Ctrl-b d` detaches when you are attached
  from a normal terminal with `wrk attach`.
- The size of a terminal follows the client that used it last. If you attach to the same
  role from two places, the newest one sets the size.

## Find in a terminal

A panel shows one screen. The history of a terminal is kept by tmux, not by the browser, so
tmux does the search: it looks through the whole history of the role (up to 50 000 lines),
scrolls the terminal to the match and marks every match. It is the same scrolled-back view
that the mouse wheel gives.

Open the find bar with **Ctrl+Shift+F** while the terminal has the focus (the default; it
can be changed like every [shortcut](shortcuts.md)), or with **Find in history** in the
role's menu. The bar appears below the terminal and takes its
own room; no row is hidden behind it.

| Gesture | What it does |
|---------|--------------|
| Type a text, **Enter** | Searches from the bottom towards older output. The bar shows the number of matches in the whole history. |
| **Enter** again, or **↑** | The previous match (older). |
| **Shift+Enter**, or **↓** | The next match (newer). |
| **Esc**, or **×** | Closes the bar, returns the terminal to the live screen, and puts the focus back in the terminal. |

- The text is searched as it is, not as a pattern. Without a capital letter the search
  ignores case; with one, it is exact.
- At the oldest match the search starts again at the newest, and the other way round.
- A match lies within one row of the terminal: a text that a long line wraps over two rows
  is not found.
- A program that draws on the whole screen (an editor, a pager) leaves no history; only
  its current screen is searched.
- While the bar is open the terminal is in the copy mode of tmux. The program keeps
  running and receives no key from the search. The wheel still scrolls. If you click into
  the terminal and type, the keys go to tmux (`q` leaves its copy mode), not to the
  program: close the bar with Esc first.
- Everyone attached to the same role sees the scrolled view and the marks, also in a
  normal terminal with `wrk attach`.
- Closing the panel closes the search as well.

Next: [Workloads and roles](workloads.md).
