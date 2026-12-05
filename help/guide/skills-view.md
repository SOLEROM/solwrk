# The Skills view

A skill is a guided job for one Claude agent: a text that tells the agent what to do, and
a few parameters that you set before it starts. **Skills** in the left menu shows every
skill of this solWrk folder. From there you set the parameters and spin the skill.

Spinning a skill starts one Claude session in tmux and opens it as a terminal panel. You
talk to the agent in that panel.

## The view

- **Cards, at the top.** One card per skill: its name, the first sentence of its
  description, whether its session is running, and how many parameters it has. Click a
  card to open the skill below.
- **Parameters, on the left.** One field per parameter, with its description. A field
  whose value differs from the skill's default has a mark on its left edge; "default"
  puts the default back.
- **How it runs.** The file, the folder the session starts in, the tmux session name,
  the permission mode, the model and the allowed tools.
- **What the agent is told, on the right.** The text of the skill's `SKILL.md`.

## Buttons

| Button | What it does |
|--------|--------------|
| **Spin** | Starts the session with the values as shown, and opens its terminal. The values are not saved by this. |
| **Open terminal** | Shows the session as a panel in the Workloads view. |
| **Stop…** | Ends the tmux session, after a question. The conversation is lost; files stay. |
| **Save values** | Keeps the values on this host, as the starting values of the next spin. |
| **Defaults** | Puts every field back to the skill's default. |

A skill has one session. While it runs, Spin is replaced by Open terminal: stop the
session to spin again with other values. A session whose program ended stays visible as
"ended" until you spin again or remove it.

The session is named `skill-<id>` and is also listed under **Other terminals** in the
left menu. Stopping the cockpit does not stop it.

## The values

A value comes from three places. The later one wins.

1. The `default` in the skill's `SKILL.md`.
2. `~/.config/solwrk/skills.yaml`, written by **Save values**. Only values that differ
   from the defaults are kept. The file is also shown in Config under Local.
3. What the form shows when you press Spin.

## The shipped skills

Each skill also has a page of its own, with how it works and where it is wired, under
[Skills](../skills/index.md).

Ten skills ship with solWrk. `new-workload` makes a team. The other nine work on a
workload that exists, and are listed here in the order of a team's life.

| Skill | What it does | Reads / writes | Needs |
|-------|--------------|----------------|-------|
| `new-workload` | Interviews you, then writes a new workload. | Writes a `workload.yaml`, role prompts and a README into a new folder. | Nothing. |
| `add-role` | Adds one role to a team that exists. | Reads the workload file and its prompts. Writes one entry in `roles` and a prompt file, after your yes. | A workload file that passes `wrk check`. |
| `plan-board` | Turns an objective into tasks on the board. | Reads the workload file, the board and the project. Appends rows with `wrk task`, after your yes. | A `board` in the workload file. |
| `review-workload` | Reviews a workload beyond what `wrk check` refuses. | Reads the workload file, the prompts and the board. Writes nothing. | Nothing. |
| `tune-prompt` | Improves the prompt of one Claude role from what the role did. | Reads the prompts, the board, the findings and, with your approval, the output log. Writes the prompt file and a backup, after your yes. | A Claude role. Best with a board, findings or `output_log`. |
| `why-stuck` | Explains one role that exited, hangs, keeps asking or does the wrong thing. | Reads `wrk status`, the workload file, the prompts and the board; the output log, the screen and the activity file with your approval. Writes nothing. | Nothing. Best with `output_log` or `activity_hooks`. |
| `groom-board` | Reports what rots on the board, with the command that corrects each thing. | Reads the board. Appends correcting rows only with **Append the fixes** on, after your yes. | A `board` with tasks. |
| `triage-findings` | Groups, compares and sorts the findings of a team. | Reads the findings, the board, the reports and the other state folders. Writes a triage note and board rows, each after a yes. | A `findings` state key; `reports` for the note, a `board` for the tasks. |
| `status-report` | Writes a dated status report of a period. | Reads the board, the findings and the reports. Writes one new file in the reports folder. | A `reports` state key; without one it asks. |
| `handoff` | Writes a handoff note for the Claude roles before a stop. | Reads the board, the findings, the reports and, with your approval, the end of the output logs. Writes one new file in the reports folder, after your yes. | A `reports` state key; without one it asks where. |

No skill starts, restarts or stops a role, and none sends a message to an agent. A skill
that writes to the board appends rows; no skill edits or deletes a line of the ledger.

### Starting a skill for a workload

The nine skills for a workload each take two parameters that say which workload is meant:

| Parameter | Meaning |
|-----------|---------|
| Workload folder | The folder that holds the workload file. The skill may work in this folder. Empty: it can only work on a workload that lies in the folder for new workloads. |
| Workload file | The name of the file in that folder when it is not `workload.yaml`, for example `night.workload.yaml`. Empty: `workload.yaml`, or the only `*.workload.yaml` there. |

You need not fill them in by hand. The `⋯` menu of a workload in the left menu has the
entry **Skills**, which opens a submenu with one entry per skill: **Add a role…**,
**Plan the board…**, **Review workload…**, **Tune a prompt…**, **Why stuck…**,
**Groom the board…**, **Triage findings…**, **Status report…** and **Handoff note…**.
The command palette has a command of the same name for each, for the workload that is
shown. An entry spins its skill with Workload folder and Workload file filled in for that
workload, and opens its terminal. The other parameters start from your saved values, and
nothing is saved by it. To get a short status report from the menu, for example, save
`short` as its Length here first.

The menu of a role has two entries more. **Tune this role's prompt…** (Claude roles only)
spins `tune-prompt` with the Role id filled in; for a front of a worker role that is the
id the workload file writes (`wrk` for `wrk-api`), because the fronts share one prompt.
**Why is this role stuck…** (any role) spins `why-stuck` with that role as its Role.

If the session of the skill is running already, possibly for another workload, nothing new
is started: its terminal is opened and a note says so. Stop that session (**Stop…** here,
or "Remove terminal…" under Other terminals) to start the skill for another workload or
another role. Each skill has a session of its own, so one does not hold back another.

If the workload's `root` lies outside the workload's folder, its board and state folders
lie outside the folders a skill was given, and Claude asks you for each file it reads or
writes there.

The parameter tables below leave out Workload folder and Workload file.

### new-workload

`new-workload` interviews you about what you want a team to achieve and how you see the
team. Then it writes a `workload.yaml`, the role prompts and a short README into a new
folder, checks the file with `wrk check`, and puts it in the menu with `wrk add`.

| Parameter | Meaning |
|-----------|---------|
| Workload name | The id and folder name. Empty: settled in the interview. |
| Objective | What the team is for. Empty: the interview asks. |
| Team shape | A first idea: manager and workers, one agent, shells only, or decide in the interview. |
| Interview depth | `quick` (about 4 questions), `standard` or `deep`. |
| Write role prompts | On: a prompt file per role, shaped by your answers. Off: the built-in prompts. |
| Save in | The folder that gets the new workload's folder. Empty: the folder for new workloads from Config. |

Its session starts in the **Save in** folder when that is set and exists, otherwise in
the folder for new workloads. The New workload dialog can start it for you: under
**Start from**, **An interview with Claude** spins it with the dialog's folder and name.
See [The Config view](config-view.md).

When it is done, edit the result in Config > Workloads and start it from the Workloads
menu.

### add-role

`add-role` asks a few questions about one more role: what it is for, its kind and id, its
tools, and for an agent what it owns, what it must not do and how it reports. It shows the
lines it will add and waits for your yes, then adds one entry to `roles`, with a prompt
file and a boot turn for a Claude role, and ends with `wrk check`. The rest of the file
stays as it is, with its comments.

Use it for what **Add a front to …** cannot do: a scribe, a read-only explainer, a shell
with a command, a second kind of worker, a new worker role with fronts.

| Parameter | Meaning |
|-----------|---------|
| Kind of role | A first idea: scribe, explainer, worker, worker with fronts, other agent, shell, or decide in the interview. |
| Role id | The id of the new role. Empty: settled in the interview. |
| Write a role prompt | On: a prompt file for the role, shaped by your answers. Off: a built-in prompt, where one fits. |

When it is done, start the role from its menu in the tree, or with
`wrk up <workload> <role>`. An agent that must know the new role, usually the manager,
learns of it when you restart it.

### plan-board

`plan-board` reads the workload file, the board and what the objective concerns in the
project. It proposes the tasks as a table, with front, priority, dependencies and an
acceptance line each, and shows the order in which `wrk next` would hand them out. After
your yes it appends one row per task with `wrk task`; it changes no task that exists.

| Parameter | Meaning |
|-----------|---------|
| Objective | What the new tasks must achieve together. Empty: the skill asks. |
| Plan or notes to start from | A file or folder inside the workload's working folder that already says what has to be done. Empty: the skill looks for itself. |
| Most tasks | The largest number of tasks proposed in one run, 1 to 40 (default 12). |
| Questions | `quick`: proposes at once from the files. `standard` (the default): asks a few questions first. |

On a fenced board the tasks are created the same way; a task that may be repeated after an
interruption can carry `idempotent=true max_attempts=<n>`.

A workload without a `board` gets no task: the skill shows the `board` block the workload
file would need, and stops. A running manager is not told of new rows; tell it in its pane.

### review-workload

`review-workload` looks for what `wrk check` lets through: a prompt that renders and says
the wrong thing, a boot turn that starts work, tools wider or narrower than the prompt
needs, an agent name another workload has, board settings and ledger rows that `wrk next`
cannot use. It ends with a list ordered by severity, each finding with the file, the line
and the exact change. It has no tool that writes.

| Parameter | Meaning |
|-----------|---------|
| Focus | `everything` (the default), `prompts`, `board` or `limits and security`. |
| Also matters of taste | Off: what breaks, what is probably a mistake, what you should know. On: also matters of taste, such as a key that only repeats a default. |

### tune-prompt

`tune-prompt` reads the prompt and the boot turn of one Claude role, and what the role
did: its rows on the board, its findings and, when the workload keeps one and you approve
it, its output log. It names where the agent went off a rule or had none, shows the
smallest change as a diff, and writes after your yes. A built-in prompt is copied into the
workload first, and the role's `prompt:` line is pointed at the copy.

| Parameter | Meaning |
|-----------|---------|
| Role id | The id of the Claude role, as the workload file writes it (`wrk`, not `wrk-api`). Empty: the skill lists the roles. |
| What goes wrong | What you saw the agent do wrong. Empty: the skill asks, or looks for trouble in the records itself. |
| Keep the old prompt | On (the default): a dated copy of the prompt file is written beside it first. Off: no copy, for a folder under git. |

The running agent keeps its old prompt. The change reaches the role when you restart it.

### why-stuck

`why-stuck` explains one role: it exited or will not start, it hangs or idles while the
board has open tasks, it keeps asking for permission, or it does the wrong thing. It
answers with the most likely cause, the evidence, and the command to run or the line to
change. It runs none of the fixes.

| Parameter | Meaning |
|-----------|---------|
| Role | The role id (`wrk-gateway`) or the agent name. Empty: the skill takes the one role that exited or is not running, or asks. |
| Symptom | `exited or will not start`, `hangs or idles`, `keeps asking`, `does the wrong thing`, or `decide from what you see` (the default). |

The output log (`wrk logs`), the role's screen (one `tmux capture-pane` command) and the
activity file are not approved in advance: Claude asks you each time, and the skill says
beforehand what it wants to read.

### groom-board

`groom-board` reads the board and reports what rots on it: claims held by a role that is
not running or silent for long, blocked tasks whose dependencies are done, tasks that can
never be picked, loops and unknown ids in `depends_on`, tasks without a title or an
acceptance line, likely duplicates and malformed rows. For each finding it gives the
`wrk task` command that corrects it, and it shows what `wrk next` hands out now.

| Parameter | Meaning |
|-----------|---------|
| Append the fixes | Off (the default): the skill only reports. On: it lists the rows it may append itself (release a stale claim, unblock a task whose dependencies are done), waits for one yes, and appends them. |
| Stale after (hours) | A claimed task with no new row for this long is reported as stale, 1 to 720 (default 24). |

It never drops or closes a task, never chooses between duplicates and never repairs a
malformed line. On a [fenced board](board.md#a-fenced-board) it appends nothing, with the
option on too: it reports, names the rows the board ignored, and gives the commands for
you to run (`wrk reconcile`, `wrk release`, `wrk reopen`, `wrk cancel`).

### triage-findings

`triage-findings` reads every finding of a workload. It groups the ones that say the same
thing, lists what contradicts what, marks what is unfiled, names the findings that ask
for work that is not on the board, and the ones a done task has settled. It is for a team
without a scribe, or with a slow one. It never changes, moves or deletes a finding.

| Parameter | Meaning |
|-----------|---------|
| Propose board tasks | Off (the default): the skill only names the findings that ask for work. On: it proposes one task for each as a table, and appends them after your yes. |
| Findings to report on | `everything` (the default), or `the last triage note`: only the findings the newest earlier note does not list. |

After the result it offers to write it as `triage-YYYY-MM-DD.md` into the reports folder,
behind a yes of its own. A workload without a `findings` state key has nothing to triage.

### status-report

`status-report` reads the board (with `wrk status`, and the ledger file for what happened
when), the findings and the reports of a period. The report says what was done, what is
in progress and by whom, what is blocked and why, what needs you, and what is next by the
board's own rule. It holds only what the files say, each statement with its task id or
file name.

| Parameter | Meaning |
|-----------|---------|
| Period | `since the last report` (the default), `today`, `7 days` or `everything`. "Since the last report" starts where the newest earlier status report ended. Days are counted in UTC. |
| Length | `short`: about five lines that can be pasted into a chat. `full` (the default): about a page, one line per task that moved. |
| Focus | One front, one role or one topic to narrow the report to. Empty: the whole workload. |
| Write the report file | On: the report is written and shown. Off: it is only shown in the terminal. |

The report is a new file `status-YYYY-MM-DD.md` in the folder of the `reports` state key;
a second one on the same day is `status-YYYY-MM-DD-2.md`, and none is ever overwritten.
The skill writes without asking. Without a `reports` key it shows the report and asks
once whether to write it beside the workload file. Without a `board` it reports the roles
and the files; without a `findings` key it skips the findings and says so.

### handoff

`handoff` writes one note for the Claude roles of a workload, before `wrk down` or after a
role has exited: for each role what it held, what is half done, what is blocked, and what
its next session must read first. It reads files only and cannot see a conversation, so
it also gives you a line to type into each role that is still up, to let the role write
its own handoff.

| Parameter | Meaning |
|-----------|---------|
| Roles | Role ids or agent names, separated by spaces or commas. Empty: every Claude role that is up or exited. |
| Length | `short` (the default): about a page for the whole team. `full`: up to a page per role. |
| Read the output logs | On (the default): the skill reads the newest part of each chosen role's output log, and Claude asks you before each read. Off: the board, the findings and the reports alone. |

The note is a new file `handoff-YYYY-MM-DD.md` in the reports folder, written after your
yes. Claimed tasks stay claimed; `groom-board` releases stale claims later.

## Writing a skill

A skill is a folder in `skills/` of the solWrk folder with a `SKILL.md` in it. The folder
name is the skill id: letters, digits, `-` and `_`. The file starts with front matter:

```markdown
---
name: review-notes
description: "Reads the findings of one workload and lists what contradicts what."
dir: solwrk
permission_mode: default
tools: [Read, Grep, Glob]
params:
  - key: workload
    label: Workload
    type: text
    default: ""
    desc: The workload whose findings are read.
  - key: strict
    type: bool
    default: false
---

# review-notes

What the agent has to do, in plain text…
```

| Key | Default | Meaning |
|-----|---------|---------|
| `description` | required | What the skill does. The card shows its first sentence. |
| `name` | the folder name | The name shown on the card. |
| `dir` | `solwrk` | Where the session starts: `solwrk` (the solWrk folder), `workloads` (the folder for new workloads; a path parameter with the key `folder` that names a folder that exists takes its place) or `home`. |
| `permission_mode` | `default` | `default`, `acceptEdits` or `plan`. |
| `tools` | `[Read, Grep, Glob]` | The tools the agent may use without asking, for example `Bash(wrk check *)`. |
| `model` | none | The model. Without it Claude uses its own default. |
| `params` | none | Up to 16 parameters. |

A parameter has a `key` (a lowercase word), and optionally `label`, `desc`, `type` and
`default`:

| `type` | Field | Extra keys |
|--------|-------|-----------|
| `text` (the default) | One line of text, at most 500 characters. | |
| `number` | A number. | `min`, `max` |
| `bool` | A checkbox. | |
| `choice` | A list to pick from. | `options` (required) |
| `path` | A folder: a full path, or one that starts with `~/`. If it exists, the agent may work in it. | |

The text below the front matter is added to the agent's system prompt as it is. It is
not a template. The parameter values arrive in the agent's first message, together with
the places of this installation: the solWrk folder, the folder for new workloads, the
manual and the role library. The agent works in the folder it starts in, and in a folder
given as a `path` parameter. It may read, but not edit, the manual, the role library and
the skill's own folder.

`tools` are approved in advance, so list only what the skill needs: `Bash` alone allows
every command, `Bash(wrk check *)` only that one.

A `SKILL.md` with a mistake is shown on its card as invalid, with the reason, and cannot
be spun. A new or changed skill is read when you open the Skills view; no restart is
needed.

## From a terminal

```bash
wrk skill                                   # the skills and their parameters
wrk skill new-workload name=docs depth=quick
wrk skill new-workload --stop
tmux -L solwrk attach -t skill-new-workload
```

Next: [The Config view](config-view.md).
