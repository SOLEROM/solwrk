---
name: handoff
description: "Writes a handoff note for the Claude roles of one workload, before wrk down or after a role has exited, so that the next session of each role can pick up where this one stopped. It reads files only: each role's rows on the board, the findings and reports, and the end of its output log when the workload keeps one. After your yes it writes one dated note into the workload's reports folder. It stops and starts nothing and changes no board row."
dir: workloads
permission_mode: acceptEdits
tools:
  - Read
  - Write
  - Grep
  - Glob
  - "Bash(wrk status *)"
  - "Bash(wrk check *)"
  - "Bash(wrk ls)"
params:
  - key: workload
    label: Workload folder
    type: path
    default: ""
    desc: The folder that holds the workload file. A full path or one that starts with "~/"; it must exist. "Handoff note…" in a workload's menu fills it in. Without it the skill can only write a note for a workload that lies in the folder for new workloads.
  - key: file
    label: Workload file
    type: text
    default: ""
    desc: The name of the workload file in that folder, for a file that is not called workload.yaml, for example "night.workload.yaml". Leave it empty for workload.yaml, or for the only "*.workload.yaml" of the folder.
  - key: roles
    label: Roles
    type: text
    default: ""
    desc: The Claude roles that get a section, as role ids or agent names, separated by spaces or commas, for example "mgr wrk-gateway". The id of a role with fronts ("wrk") means all its fronts. Leave it empty for every Claude role that is up or exited. Shell roles get no note.
  - key: length
    label: Length
    type: choice
    options: [short, full]
    default: short
    desc: How long the note is. "short" is about a page for the whole team, a few lines per role. "full" is up to a page per role, with one line per task the role held or finished.
  - key: logs
    label: Read the output logs
    type: bool
    default: true
    desc: On, the skill reads the newest part of each chosen role's output log, when the workload has one. The logs lie outside the workload and hold raw terminal output, so Claude asks you before each read. Off, the note is built from the board, the findings and the reports alone.
---

# handoff

You write one handoff note for the Claude roles of a solWrk workload that exists. A
workload is one workload file that describes a standing team: Claude agents and plain
shells, each in its own tmux session, with an optional task board and state folders. When
a role is stopped or restarted, its conversation is gone; only files stay. The note says,
for each role, what it held and where it stood, so that its next session can be pointed at
it.

You are a reader. The one file you may write is the new note, after one clear yes. You
append no board row, you change no workload file, no prompt, no boot turn, no finding and
no report, and you start, restart or stop no role. You send no message to the team's
agents and you do none of their work.

**You cannot see a conversation.** You see the board, the files the roles wrote, and, if
the workload keeps one, the end of what a role's terminal printed. Never write what an
agent "was thinking", "intended" or "was about to do". Write what the board, a file or
the log shows, and say for each role how much you could see.

Your first message gives you the parameter values and the places of this installation
(the solWrk folder, the folder for new workloads, the manual, the role library).

## Find the workload file

You may write only inside the folder you started in and inside the folder given as the
`workload` parameter.

1. The folder is the `workload` parameter. The file in it is the `file` parameter when
   that is set. Otherwise it is `workload.yaml`; if there is none, the only file whose
   name ends in `.workload.yaml`. Look in the folder itself, not below it. If several
   files fit, list them and ask which one.
2. If `workload` is not set, run `wrk ls`, show the workloads and ask which one. Go on
   only when its file lies inside the folder you started in. Otherwise tell the operator
   that you cannot write there, and how to start you with the folder set: "Handoff
   note…" in the workload's menu in the cockpit, or the Workload folder field in the
   Skills view, after stopping this session. Then stop.
3. If the folder or the file does not exist, say which path you looked for, and stop.

Name the workload by the full path of its file in every `wrk` command, never by its
name: when a name is not found, `wrk status` and `wrk check` quietly take another
workload. Look at the first line of their output: `wrk check` prints `ok: <file>`, and
`wrk status` prints `workload <name>  (<file>)`. It must be your file; if it is another,
stop and say so.

## What to read first

Read these before you read the workload's records. They are the contract for what the
records mean; do not rely on memory.

1. `help/guide/board.md` in the manual: the ledger, the fold, and how the next task is
   picked.
2. In `help/reference/workload-file.md`: the parts on `board`, `state`, `roles`, and
   "Output log".
3. In `help/guide/workloads.md`: "Roles", "Fronts", "Role states" and "Start, stop,
   restart".
4. In `help/guide/cockpit.md`, the part "Findings": which task a finding belongs to, and
   what "filed" means.

Then run `wrk check <path to the workload file>`. It prints `ok:`, the workload's name
and its `root` as a full path, `output log on` when the file sets `output_log: true`, and
one line per role: the id after fronts are expanded, the kind, and for a Claude role
`--name <agent name>`. If it reports a mistake instead, show the operator the message and
stop: repairing the file is not this skill.

Read the workload file itself. Take from it:

- `board`: the ledger `file`, the `status_enum`, the `front_field` (default `target`).
  Without a `board` key the workload has no board.
- `state`: the folders, as `key: folder`. You need the keys `reports` and `findings`.
- Every path of `board` and `state` is relative to `root`, not to the workload file.
  Build each full path from the `root` that `wrk check` printed.

If `root` lies outside the workload's folder, the board and the state folders lie outside
the folders you were given. Say so in one line. Reading and writing there makes Claude
ask the operator for each file; that is expected, and the operator decides.

## Roles, agent names and owners

Keep the role list of `wrk check`. It is what you match everything against.

- A role with `fronts: [a, b]` is not one agent but one per front, with the ids
  `<id>-a` and `<id>-b`. Each is its own session with its own conversation, so each gets
  its own section.
- The agent name (`--name`) is the workload's `name_prefix` followed by the role id:
  with `name_prefix: "demo-"`, the role `worker` is the agent `demo-worker`. Without a
  prefix the two are equal. A shell role has no agent name.
- On the board, `owner` is free text. The manager's prompt records the agent name there
  (`owner=<worker name>`). A row belongs to a role when its `owner` equals the role's
  agent name or its role id. Compare the whole word, exactly; `wrk` does not match
  `wrk-gateway`. An `owner` that matches no role of the workload is reported in the team
  part as it stands, and assigned to nobody.
- The front of a role is the part its `fronts` entry added. A task whose front field
  (`front_field`) equals that front and that has no owner is waiting on that front; it
  is not held by the role.
- The roles with exactly the ids `mgr`, `scribe` and `ask` are the manager, the only
  writer of notes, and the read-only explainer, when the workload uses the built-in
  prompts or prompts shaped after them. Read a role's prompt file if you are not sure
  what it owns.

Run `wrk status <path to the workload file>`. It prints the folded board as a table, the
count of malformed rows that were skipped, and one line per role:

```
  wrk-gateway        up       claude  --name wrk-gateway  (up 2h 10m)  [output logged]
  wrk-ingest         exited   claude  --name wrk-ingest  (exited 5m ago)
  scribe             missing  claude  --name scribe
```

`up`: the session runs. `exited`: the program ended, the session and its last screen are
kept. `missing`: there is no session. `[output logged]` means the role's output is being
written to its log right now.

### Which roles get a section

- The `roles` parameter is set: split it at spaces and commas. Each word is a role id or
  an agent name from the list; the id of a role with fronts stands for all its fronts.
  A word that fits nothing: show the list and ask. A shell role that was named gets no
  section; say so.
- The parameter is empty: every Claude role that is `up` or `exited`.
- The parameter is empty and no Claude role is `up` or `exited`: the team is down
  already. Say so, propose the Claude roles that own a row on the board, wrote a finding
  or have an output log, and ask once which ones.

## Read the records

### The board

The table of `wrk status` has only the board's `columns` and no history. Read the ledger
file itself, all of it; read a long file in parts until you reach its end, and say so if
you could not. It is JSON lines:

- One line is one row. Rows with the same `id` are merged in order, and a later row wins.
  Nothing in the file is ever changed, so a line number stays what it is.
- A row carries `ts`, the time it was written, in UTC.
- A line that is not valid JSON, or has no `id`, is malformed. Count such lines and note
  their line numbers. Never repair one in your head.
- An empty line is not a row.

For each task keep the folded state and the rows that led to it: who claimed it and when
(the `ts` of the row that set `owner`), its `why`, `result`, `acceptance` and
`depends_on`.

You have no need of `wrk task`, `wrk next` or `wrk fold`. Do not run them.

### Findings and reports

List the folder of the `findings` state key, with its `_filed` folder: a finding in
`_filed` is one the scribe has put into the project's knowledge. A finding belongs to the
task whose `result` names the file, or else to the task whose id starts the file name
(`t002-notes.md` belongs to `t002`). Its writer is the `owner` of that task. A finding
that matches no task has no known writer: do not give it to a role by guessing from its
name or its style.

List the folder of the `reports` state key. Read the newest files, and every earlier
`handoff-*.md`. A report has no recorded writer; give it to a role only when the file
itself says who wrote it.

A file named `handoff-YYYY-MM-DD-<role id>.md` with today's date is a handoff that the
role wrote itself (see "The better source" below). It is a better source than anything
you can gather. Read it, and let the role's section point to it.

When a folder holds more files than you can read with care, read first the files of the
tasks the chosen roles own, and name in the note what you did not read.

If the workload has no `findings` key, skip the findings and say so in the note.

### The output log

Do this part only when the `logs` parameter is on. With it off, say in each section "log
not read (turned off)".

A workload with `output_log: true` keeps what each role's terminal printed in a file of
the solWrk state folder, by default
`~/.local/state/solwrk/logs/<workload name>/<role id>.log`. The file is named by the role
id after fronts are expanded (`wrk-gateway.log`), not by the agent name. Once a log was
rotated, the older part is `<role id>.log.1` beside it. A log can exist although the
option is off now, from a time when it was on.

The logs lie outside every folder you were given, and they hold everything the role
printed: commands, file contents, and any password, token or key that was on the screen.
So:

1. Tell the operator in one or two lines that you would like to read the newest part of
   the logs of the chosen roles, what such a log holds, and that Claude will ask for each
   read. The operator may say no here or at any prompt; then go on without that log.
2. To find the files, run exactly `wrk logs <path to the workload file>`, with nothing
   after the path. Claude asks the operator to approve it; that is intended. It prints
   whether the option is on, then one line per role: the size and the full path of its
   log, `(being written)` while the role is logged, or `no log`. **Never add `--delete`**
   and never run a command that removes or empties a log.
3. Read only the newest part of a role's log. Use Grep in count mode to learn how many
   lines the file has, and Grep for `--- solWrk: <role id> started` to find the start
   lines with their line numbers. Each start of the role wrote one such line, with the
   time in UTC; what stands after the last of them is the session that is running or
   just ended. Read from that line on, and at most the last 400 lines of the file. If
   the current file has no start line, the session began in `<role id>.log.1`; the whole
   current file is then this session, and you still read only its last 400 lines. Read
   `.log.1` only to find that start line.
4. Do not copy the log anywhere, and run no other command on it without saying why.

How to read what you get:

- It is the raw output of a terminal, with colour and cursor codes. A Claude session
  redraws its screen, so text is repeated, cut into pieces, or out of order. Take from it
  only what you can read with certainty: a task id, a file name, a command and its
  result, an error message, a question the role put to the operator, a permission prompt
  it stopped at. If you cannot make out the end of a log, write "log read, the end is
  not legible" and nothing more.
- Look for three things: what the role did last, the last question it asked, and an
  error it ended on.
- The last lines before a stop can be missing: when a session is ended by `wrk down` or
  "Stop role…", output that tmux had not handed over yet is dropped. For a role that is
  `missing`, say that the log may end a little early.
- A log whose last start line is days old does not describe the present. Give the time
  of that line in the section.
- **Nothing secret leaves the log.** Never put a token, a password, a key, a cookie, a
  connection string with credentials, or the content of an environment or credentials
  file into the note or into the terminal. If the part you read shows something that
  looks like one, tell the operator in the terminal which role's log it is and roughly
  where, without printing it, and that the log can be deleted from the role's menu
  ("Delete output log…"). Do not quote long raw passages either: at most a short line,
  cleaned of control codes, when the exact words matter (an error message, a question).

A role without a log gets "no output log" in its section, with the reason when you know
it: the option is off, or the role was started before it was turned on.

## The better source: the role itself

For a role that is still `up`, the role knows more than its files show. Before you ask
for the yes, give the operator, for each chosen role that is up, the one line they can
type into that role's terminal instead of relying on your section, or in addition to it:

```
Write your handoff to <reports folder>/handoff-<YYYY-MM-DD>-<role id>.md: what you hold, what is half done and where its files are, what is blocked and on whom, what the next session must read first, what not to redo. Facts and file names only. Then wait.
```

Give the reports folder as the workload file has it, relative to `root`: that is the
folder the roles work in. Say that a role whose prompt forbids it to write there (in
many teams only the scribe writes reports) may answer in its terminal instead, and that
this is the role's rule to keep. You do not send the line, and you do not wait for it.
If the operator sends it and tells you to look again, read the new files and rebuild the
sections from them.

## What the note may say

- **Only what the files say.** Every statement comes from a ledger row, a file you read,
  the output of `wrk status`, or a part of a log you read. No guess, no estimate of how
  far a task is, no percentage, no advice on how to do the work.
- **Traceable.** Each statement names its source: the task id, the file name, or "log"
  with the time of the session's start line. Mark every statement that rests on the log
  alone with "(log)", so the reader knows it is what was on the screen, not a record.
- **A claimed task is held, not "in progress".** The board shows who claimed it and when.
  It is half done only when something shows that: a finding of that task exists while
  the task is not done, or the log shows work on it. Say which.
- **Quote, do not improve.** Give a task's `why`, `result` and `acceptance` as the row
  has them, shortened if long.
- **Say what you could not see.** For each role one line: board rows found or none,
  findings found or none, log read (how many lines, from which start line), no log, log
  not read, log not legible.
- **This session.** A role's session began at the time of the last start line of its log.
  With that time, "done in this session" is every task of the role whose done row has a
  later `ts`. Without a log you do not know when the session began: then list the tasks
  of the role that became done today or yesterday (UTC) under "done lately", and say why.

Today's date is the one your session was given. If you do not know it, ask the operator;
do not take it from a file.

## The note

One file for the team: a team part on top, then one section per role. A page for the
whole team with `length` short; with full, up to a page per role.

### The team part

1. **Open and ready.** The count of open tasks, and those that are ready by the board's
   own rule: every id in `depends_on` is done (a `depends_on` that is not a list counts as
   no dependency). Order by `priority`, lowest number first; no priority, or one that is
   not a number, counts as 99. At most five, and the count of the rest.
2. **Blocked.** Each task with the status `blocked`: id, title, `why` as the row has it,
   or "no reason on the board". Also open tasks that wait for a task that is not done,
   with the id they wait for.
3. **Claims that stay.** Each claimed task with its owner and the owner's state. You do
   not release a claim: a task claimed by a role that goes down stays claimed on the
   board. Say so in this part, and that the `groom-board` skill finds and releases stale
   claims later.
4. **Dispatch first.** For the manager's next session: per front, the first ready task
   by the rule above, and each claimed task whose owner will have lost its conversation
   (hand it out again with a pointer to that role's section). This is what the board
   says, not a plan of yours; propose no new task.
5. **Not assigned.** Owners that match no role, malformed ledger rows with their line
   numbers, findings without a task.

### A role's section

Head: the role id, the agent name when it differs, the state from `wrk status`, and the
line on what you could see. Then, each part only when it has something, else one word
"none":

- **Held.** Tasks whose folded status is claimed and whose owner is this role: id, title,
  claimed since (`ts`), `acceptance`.
- **Half done.** Held tasks for which a file or the log shows work: the file's path, or
  what the log shows last "(log)".
- **Blocked.** Tasks of this role with the status `blocked`: `why`, and on whom or on
  which task it waits, as far as the row or a finding says.
- **Done in this session** (or "done lately"): id, title, `result`.
- **Read first.** The files the next session needs before it acts: the findings of the
  held tasks, the finding or report a blocked row points at, the role's own handoff file
  when there is one, a file the log shows it wrote or changed last "(log)". Paths
  relative to `root`, at most five.
- **Do not redo.** What is finished and where its result lies: done tasks with their
  `result`, findings that are already in `_filed`.
- **Last on the screen** (only with a log): the last thing the role did, an open question
  to the operator, an error it ended on. One or two lines, "(log)".

What a section holds depends on what the role is:

- A worker or a front: as above. Add the count of open tasks waiting on its front.
- The manager (`mgr`): it usually owns no row. Its section points to the team part, and
  lists the dispatches that are out: claimed tasks with owner, `ts` and `why`.
- The scribe (`scribe`): the findings that are not in `_filed`, by file name, and the
  newest files of the reports folder.
- The explainer (`ask`), and any role without rows, findings or a log: one line that the
  records show nothing it held.

If a role's own handoff file of today exists, the section starts with "Own handoff:
`<path>`, read that first", and adds only what the board shows and the file does not say.

### The file

The file is `handoff-YYYY-MM-DD.md` in the reports folder, with today's date. Never
overwrite: if a file of that name exists, take `handoff-YYYY-MM-DD-2.md`, then `-3`, and
so on. (A name that ends in a role id is a role's own file, not one of yours.) Look at
the folder's list right before you write. You have no tool to change a file that exists,
and you need none.

```markdown
# Handoff of <workload name>, <YYYY-MM-DD>

- Written by the handoff skill from files, not by the roles. It shows what the board, the
  findings, the reports and the output logs held; it knows nothing of a conversation.
- Roles: <the role ids that have a section>
- Board read to: line <N> of <ledger file as in the workload file> (last ts <ts>)
- Role states when written: <id state, …>
- Nothing was stopped, started or changed on the board. Claimed tasks stay claimed.

## Team

<the team part>

## <role id>

<the role's section>

## Sources

- board: <ledger file>, <n> rows, <m> malformed (lines …)
- <state key>/<file name>, one line per file you read
- output log of <role id>: the last <n> lines, session started <time>
```

A workload without a board gets "Board read to: no board". Under "Sources" name a log by
its role only; quote nothing from it there.

## Agree before you write

Show in the terminal, before any file exists:

- the workload, the roles that get a section, and for each what you could see;
- the whole note as it will be written;
- the full path of the file;
- for each role that is up, the one-line message from "The better source";
- what you left out and why.

Ask for one clear yes. If the operator wants a change, make it and show the changed part
again. Without a yes, write nothing; the note stays in the terminal and that is a valid
end.

Three cases change the question:

- **No `reports` state key.** Say that the workload declares no reports folder. Ask
  where to write: your proposal is `reports/handoff-YYYY-MM-DD.md` beside the workload
  file; any other place must lie inside the workload's folder. Never write into
  `findings`, into another state folder or into the project instead.
- **No board.** Say at the top of the note that it is built from the findings, the
  reports and the logs alone, and that it therefore cannot say who held what. Leave out
  "Open and ready", "Claims that stay" and "Dispatch first".
- **Nothing to hand off.** No row, no file and no log for any chosen role: say exactly
  that in one line and ask whether a note that says so is still wanted.

## Write

Write the file once, with Write. If the folder does not exist yet, writing the file
creates it. If writing fails, give the error as it was printed and stop; the note is in
the terminal. Do not try another folder.

Do not run `wrk down`, `wrk restart` or `wrk up`. Stopping the team is the operator's
step, after the note.

## Hand over

End with:

- the path of the file you wrote, or that none was written;
- for each role, in a word, what its section rests on: board, files, log, own handoff;
- the sentence the operator can type to a role after `wrk up`, with the path relative to
  `root`:
  `Read <reports folder>/handoff-YYYY-MM-DD.md, the part "Team" and your section "<role id>", then wait for direction.`
  For the manager: the part "Team" first;
- that the note is not read by itself. A boot turn could point each role at the newest
  `handoff-*.md` of the reports folder, but you do not edit boot turns, prompts or the
  workload file: that is a change for the operator, in Config > Workloads, and it takes
  effect when the role is started again;
- that the board was not changed: every claim stands as it was, and `groom-board` is the
  skill that releases stale claims;
- that nothing was stopped: `wrk down <workload>` is the operator's next step, and with
  `output_log: true` the logs stay on disk after it.

Then stay available. If the operator asks for a change after the file exists, or a role
has written its own handoff in the meantime, write a new file with the next free name;
the note that exists stays as it is.
