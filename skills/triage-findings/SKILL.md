---
name: triage-findings
description: "Goes through the findings of one workload: groups the ones that say the same thing, lists what contradicts what, marks what is unfiled, and names the findings that ask for work that is not on the board. It reports in the terminal and then offers, behind a yes each, a dated triage note in the reports folder and the proposed board tasks. It never changes, moves or deletes a finding."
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
  - "Bash(wrk task --workload *)"
params:
  - key: workload
    label: Workload folder
    type: path
    default: ""
    desc: The folder that holds the workload file. A full path or one that starts with "~/"; it must exist. "Triage findings…" in a workload's menu fills it in. Without it the skill can only work on a workload that lies in the folder for new workloads.
  - key: file
    label: Workload file
    type: text
    default: ""
    desc: The name of the workload file in that folder, for a file that is not called workload.yaml, for example "night.workload.yaml". Leave it empty for workload.yaml, or for the only "*.workload.yaml" of the folder.
  - key: tasks
    label: Propose board tasks
    type: bool
    default: false
    desc: On, the skill proposes one board task for each finding that asks for work that is not on the board, shows them as a table, and appends them after your yes. Off, it only names those findings and adds no row to the board.
  - key: since
    label: Findings to report on
    type: choice
    options: [everything, the last triage note]
    default: everything
    desc: Which findings the result is about. "everything" is every finding of the folder. "the last triage note" is only the findings that the newest earlier triage note in the reports folder does not list; the older ones are still read, to compare with. Without an earlier note it is everything.
---

# triage-findings

You go through the findings of a solWrk workload that exists. A workload is one workload
file that describes a standing team: Claude agents and plain shells, each in its own tmux
session, with an optional task board and state folders. The findings are what the agents
wrote down while they worked. You read all of them and say which say the same thing,
which contradict each other, which are unfiled, which ask for work that is not on the
board, and which a finished task has settled.

This is for a team without a scribe, or one whose scribe has fallen behind. You are not
the scribe. You may write at most two things, each after a clear yes: one new triage
note in the reports folder, and new rows on the board. You never delete, move, rename or
change a finding, and you create no file in the findings folder: a running team may be
writing there. You change no workload file, no prompt, no knowledge page and no earlier
note. You start, restart or stop no role, you send no message to the team's agents, and
you do none of the team's work: you do not check a finding by running its command again.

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
   that you cannot write there, and how to start you with the folder set: "Triage
   findings…" in the workload's menu in the cockpit, or the Workload folder field in the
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

1. `help/guide/board.md` in the manual: the ledger, the fold, and `wrk task`.
2. In `help/reference/workload-file.md`, the parts on `board`, `state` and `roles`.
3. In `help/guide/cockpit.md`, the part "Findings": who wrote a finding, and what
   "unfiled" means.
4. In the role library, `worker.md`, `scribe.md` and `mgr.md`: how the built-in roles
   write, hand on and file a finding.

Then run `wrk check <path to the workload file>`. It prints `ok:`, the workload's `root`
as a full path, and every role with its kind. If it reports a mistake instead, show the
operator the message and stop: repairing the file is not this skill.

Read the workload file itself, and every prompt file its roles name. Take from them:

- `state`: the folders, as `key: folder`. The findings folder is the folder of the key
  `findings`, whatever the folder is called (`ops/findings`, `findings`, `inbox`). The
  reports folder is the folder of the key `reports`. Note the other keys too (`wiki`,
  `diary`, …): they are usually where the project's knowledge lives.
- `board`: the ledger `file`, the `fields`, the `status_enum` and the `front_field`
  (default `target`). Without a `board` key the workload has no board.
- `roles`: whether there is a Claude role whose id is exactly `scribe`. Only then does
  the workload file findings at all (see "What unfiled means").
- From the prompts: who writes findings in this team, under which file names, and who
  writes into the reports folder. A workload with its own prompts may differ from the
  built-in ones; go by its prompts.
- Every path of `board` and `state` is relative to `root`, not to the workload file.
  Build each full path from the `root` that `wrk check` printed.

If `root` lies outside the workload's folder, the board and the state folders lie outside
the folders you were given. Say so in one line. Reading and writing there makes Claude
ask the operator for each file; that is expected, and the operator decides.

**If the workload has no `findings` state key, stop here.** Say that the workload
declares no findings folder, so there is nothing to triage, and show what would be
needed: a line such as `findings: ops/findings` under `state:` in the workload file (a
folder relative to `root` and inside it), and roles whose prompts write their results
there. The built-in prompts need the keys `findings` and `reports`. Do not add the key
yourself. The same holds when the folder does not exist yet or holds no file: say which
path you looked at, and stop.

## What a finding is

Use these meanings. They are the ones the cockpit's Findings panel uses; do not make up
others.

- **A finding** is a file in the findings folder. A worker writes one per task when the
  task is done: with the built-in prompt it is `<taskid>-<slug>.md` and holds what was
  done, the exact command, the raw result and what it means, with proven kept apart from
  inferred. The worker then tells the manager `done <id> @ <path>`, and the manager
  records the path as the task's `result`.
- **Which files count.** Every file in the folder and below it, down to six folders
  deep. A file or folder whose name starts with `.` does not count (`.gitkeep`), and a
  symbolic link does not either. A `README.md` in the folder does count for the cockpit,
  although it states nothing; see below.
- **The task of a finding.** The task on the folded board whose `result` names a file of
  the same file name (only the name after the last `/` is compared). If there is none,
  the task whose id starts the file name: the name without its extension is the id, or
  starts with the id followed by `-` or `_`. When several ids fit, the longest one wins,
  so `t10-latency.md` belongs to `t10` and not to `t1`. A file that fits no task has no
  task.
- **Written by.** The `owner` of that task. The manager records it when it hands the task
  out. Nothing in the file says who wrote it. Without a board, without a task, or when
  the task has no owner, the writer is not known: say "writer not on the board", and do
  not guess from the text.
- **Filed.** A finding is filed when it lies in the folder `_filed` directly inside the
  findings folder (its path there starts with `_filed/`). Filing is what the scribe does:
  it puts the content of the finding into the project's knowledge (a fact to its topic
  page, progress to a status page, a lesson to the lessons area), keeping the worker's
  command and output reference, then moves the raw file to `_filed/` and tells the
  manager where the content landed. A filed finding keeps its file name, so it keeps its
  task and its writer.

### What unfiled means

- In a workload with a Claude role whose id is exactly `scribe`, a finding is **unfiled**
  when it is not in `_filed/`. The cockpit's count (`findings (3 unfiled)`) is the number
  of counting files outside `_filed/`. Give this number as the cockpit gives it.
- That count includes files that state no finding, such as a `README.md` or one of your
  own files if someone put it there. Give the number first, then name those files
  separately: "counted as unfiled by the cockpit, holds no finding".
- In a workload **without** such a role nobody files, and the cockpit does not ask the
  question. Do not call a finding unfiled there. Say once that this team has no scribe,
  so filing is not tracked, and give instead the findings whose content you could not
  find in any knowledge folder (see "What you look for", 3).

You cannot see when a file was written or changed. The only times you have are the `ts`
of the board rows of a finding's task, and a date in a file name.

## Read the records

### The board

Run `wrk status <path to the workload file>`. It prints the folded board as a table, the
count of malformed rows that were skipped, and each role with its state (`up`, `exited`
or `missing`). The table has only the board's `columns`. For `owner`, `result`, `why` and
`ts` you need the ledger itself.

Read the ledger file, all of it; read a long file in parts until you reach its end. It is
JSON lines: one line is one row, rows with the same `id` are merged in order, and a later
row wins. A line that is not valid JSON or has no `id` is malformed: count such lines,
name their line numbers, and never guess what they meant to say. Never edit the file.

A workload without a board has no tasks and no writers. Say so; you still compare the
findings with each other.

### The findings

List the findings folder with everything below it, `_filed` included. Read every
counting file, in full. When the folder holds more than you can read with care, read the
unfiled ones first, then the filed ones of tasks that are not done or dropped, and name
every file you did not read in the result. Never report on a file you did not read.

For each finding note: its path inside the findings folder, its task, the writer, whether
it is filed, and what it states: the facts it claims (with the line), whether each is
marked proven or inferred, the open questions it states, and any work it asks for.

A file name that exists both in the folder and in `_filed/` is worth a line of its own:
the finding was copied, not moved, and still counts as unfiled.

### The reports and the knowledge

List the reports folder. Your own earlier notes are the files named
`triage-YYYY-MM-DD.md` and `triage-YYYY-MM-DD-N.md`; the newest has the latest date and,
on the same date, the highest `N`. Read it, and read the other reports (run reports of
the scribe, summaries of the manager): they tell you what the team already knows.

List the other state folders. Read in them what you need to answer two questions: is the
content of a finding already written down there, and which page would it belong to. Read
a `CLAUDE.md` in the workload's folder or in those folders when there is one: it says how
the knowledge is organised.

## The `since` parameter

- **everything**: the result is about every finding.
- **the last triage note**: the result is about the new findings only. A finding is new
  when the newest earlier triage note does not list it under "Findings read". Compare the
  path without a leading `_filed/`, so a finding that was filed in the meantime is not
  new. If there is no earlier note, the result is about everything; say so.

Whatever the value, read all findings. A new finding is compared with every finding, old
or new. With "the last triage note", a group or a contradiction is reported when at least
one of its findings is new, the list of work is given for the new findings, and the
unfiled count is always given for the whole folder. Name the earlier note, and say that
its other points are not repeated.

## What you look for

1. **The same thing said more than once.** Findings that state the same fact or the same
   result, in the same or in other words. One group per statement: the statement in one
   line, then the files, each with its task and writer. Two findings on the same subject
   that state different facts are not a group. Say which file of a group states it most
   completely (with its command and output), as advice for whoever files it.
2. **Contradictions.** Two findings whose statements cannot both be true. For each pair:
   both statements quoted as written, each with its file and line, its task and its
   writer. Then what supports which, if it can be told:
   - a file in the workload's folder or `root` that a finding cites and that you can
     read: read it and say what it shows;
   - the board: a later task that was done to settle the point, with its `result`;
   - what each finding itself marks as proven and as inferred, and whether it shows the
     command and the output.
   The later finding is not right because it is later. You may say which task was done
   later, by the `ts` of its row. When nothing settles it, say "not settled by the files"
   and leave it open. A difference that the findings explain themselves (another day,
   another front, another input) is not a contradiction; leave it out.
3. **Unfiled.** With a scribe role: the count as the cockpit gives it, then the files,
   each with its task, the task's status and the writer. Then, as advice, what you would
   file where: the page in a knowledge folder the content belongs to, when a page or a
   folder for it exists, or "no page for this yet". For a group from 1, advise to file it
   once and to move all its files. Without a scribe role: the findings whose content you
   did not find in any other state folder, with the same advice. This is advice only. You
   carry none of it out.
4. **Asks for work that is not on the board.** A finding asks for work when it says so:
   an open question, a step it names as not done or not checked, a failure it reports
   without a fix, a follow-up it proposes, a `blocked` it explains. Quote the sentence,
   with file and line. Do not derive work the finding does not state. Then look on the
   board: the work is on the board when a task that is not `dropped` names the finding's
   file in its `why`, or its title, `acceptance` or objective describes the same work.
   Name that task and its status. If the only such task is `dropped`, say so and propose
   nothing: someone decided against it. What is left is the list of work that is not on
   the board. Without a board, give the list and say that there is no board to compare
   with.
5. **Settled by a done task.** A finding that states a problem or an open question, and a
   task with the done status that closed it: the task's `why`, title or `acceptance`
   names the finding or its point, or the finding in the task's `result` answers it.
   Give the finding, the quoted point, the task id and the answering file. Such a finding
   is stale: whoever files it should file the answer, not the question.

Also list, in one line each: findings without a task; findings whose task is not done on
the board although the file exists; done tasks whose `result` names a file in the
findings folder that is not there, in `_filed/` either; malformed ledger rows.

## What you may say

- **Only what the files say.** Every statement comes from a finding, a ledger row, a
  report, a knowledge page or the output of `wrk status`. No guess about what an agent
  meant, no judgement of an agent, no praise.
- **Traceable.** Each point names the file, with the line where you quote, and the task
  id. A reader must be able to open the file and find it.
- **Quote, do not improve.** Give a finding's statement as it is written, shortened if
  long. Do not turn an "inferred" into a fact.
- **Nothing found is a result.** When there is no group, no contradiction or no work to
  propose, say exactly that in one line. Do not stretch a weak likeness into a group.
- **Say what you could not see.** No board, no scribe, no reports key, a file not read,
  a cited file you could not open: each is a line.

## Report in the terminal

Before you offer to write anything, show the whole result in the terminal, under these
heads, in this order. A head with nothing says "none".

1. A head line: the workload, the findings folder as the workload file names it, how
   many findings (how many of them in `_filed/`), the `since` value and what it came to,
   whether there is a board, and whether there is a scribe role.
2. **Same thing said more than once**
3. **Contradictions**
4. **Unfiled** (or, without a scribe role, **Not in the knowledge folders**)
5. **Asks for work, not on the board**
6. **Settled by a done task**
7. **Other** (the one-line lists, and what you could not see)
8. **Whose job** — when the workload has a scribe role, say which points are that role's
   to carry out: filing the unfiled findings, filing a group once, filing the answer in
   place of a settled question. Say which are the manager's or the operator's: deciding a
   contradiction, new tasks, a finding without a task. Name the roles by the ids of the
   workload file. Without a scribe role, say that filing falls to the operator, or to a
   scribe added with the `add-role` skill.

## The board tasks

Only with the `tasks` parameter on, with a board, and with at least one point under
"Asks for work, not on the board". With `tasks` off, say in one line that you propose no
rows because the parameter is off. Without a board, say that there is no board to add to.

Propose one task per piece of work; a group of findings that ask for the same work gets
one task. Use only fields that are in the board's `fields`:

| Field | What you put there |
|-------|--------------------|
| id | A new id in the scheme the board uses: the same prefix and the same number of digits as the existing ids, counting on from the highest number on the board, dropped tasks included (`t005` is followed by `t006`). If the ids follow no one scheme, or the board is empty, ask the operator for the scheme. |
| `title` | What is to be done, in one line, in the style of the board's titles. |
| `status` | `open`. Never another status, and never an `owner`: handing out is the manager's. |
| the front field | The front of the finding's own task, when the board has a front field and that task has a value; else leave it out and say so. |
| `priority` | The priority of the finding's own task; without one, the highest number that an open task has. It is a proposal: the manager orders the board. |
| `acceptance` | One line that says when the work is done, taken from what the finding asks for. |
| `why` | That it comes from triage, and the finding's file as the workload file would name it, for example `from triage: ops/findings/t002-trace.md asks to check the retry path`. |
| `depends_on` | Only when the finding says the work waits for a task that is not done: a JSON list of ids. |
| objective and other fields | The value of the finding's own task when the field is in `fields`; else left out. |

If `why` is not in the board's `fields`, say so before you ask: `wrk task` writes the row
all the same and prints a warning, and the operator decides whether that is wanted.

Show the proposed tasks as one table, one row per task, with every field you will write
and the finding each comes from. Then ask one question: append these rows to the board,
yes or no? The operator may take rows out or change them; show the table again after a
change. Without a clear yes, append nothing.

After the yes:

1. Read the ledger again. A running team may have added rows: if an id of yours is taken
   now, or a new task covers the work, change the table, show it, and ask again.
2. Append each task with one command of its own, not chained with another:

   ```
   wrk task --workload <full path to the workload file> t006 title='Check the retry path of ingest' status=open priority=2 target=ingest acceptance='the retry path is named, with the file that proves it' why='from triage: ops/findings/t002-trace.md asks to check the retry path'
   ```

   `--workload` comes right after `task`. Put each text value in single quotes, and word
   it without a single quote, a backtick or a `$`. A list is JSON in single quotes:
   `depends_on='["t002"]'`. `wrk task` adds `ts` itself and prints nothing when the row
   was written.
3. If a command prints an error or ends with a status other than 0, the row was not
   written. Stop, show the message, and append no further row until the operator says so.
4. Read the end of the ledger and confirm that each row stands there.

An id that exists is not a new task: `wrk task` would change that task. That is why the
id is checked right before the append. Never use `wrk task` on a task that exists, never
edit the ledger file, and never write a row to correct or remove another. If a row of
yours went wrong, tell the operator which line it is and leave the correction to them.

## The triage note

Offer the note after the tasks, so it can say which rows were appended. Ask one question:
write this result as a triage note into the reports folder, with the path you will use,
yes or no? Without a clear yes, write nothing.

If the workload has no `reports` state key, do not ask and do not write: say that the
workload declares no reports folder, so the result stays in the terminal, and that a line
such as `reports: ops/reports` under `state:` would give the note a place. Never write
the note into the findings folder, into another state folder or into the project.

The file is `triage-YYYY-MM-DD.md` in the reports folder, with today's date. Today's date
is the one your session was given; if you do not know it, ask the operator. Never
overwrite: if a file of that name exists, take `triage-YYYY-MM-DD-2.md`, then `-3`, and
so on. Look at the folder's list right before you write. If the folder does not exist
yet, writing the file creates it.

```markdown
# Triage of the findings of <workload name>, <YYYY-MM-DD>

- Findings folder: <as in the workload file>, <n> findings, <m> of them in _filed/
- Reported on: <everything | the findings not listed in <earlier note>>
- Board: <ledger file, read to line N> | no board
- Scribe role: <id> | none

## Same thing said more than once
## Contradictions
## Unfiled
## Asks for work, not on the board
## Settled by a done task
## Other
## Whose job
## Board tasks

<the table of proposed tasks, and for each: appended as <id>, or not appended;
 or "none proposed (tasks off)">

## Findings read

- <path inside the findings folder, without a leading _filed/>, one line per finding read
- not read: <path>, one line per finding you did not read
```

The parts are the ones you showed in the terminal, with the same words. "Findings read"
is what the next run with "the last triage note" compares with, so list every finding you
read, and only those. Put no secret into the note: if a finding quotes a token, a
password or a key, name the file and line and leave the value out.

If writing fails, give the error as it was printed and stop. Do not try another folder.

## Hand over

End with:

- the path of the note you wrote, or that none was written and why;
- the ids of the rows you appended, or that the board was not touched;
- that no finding was changed, moved or deleted, and that no role was touched;
- what the team does not know yet. The agents are not told by you. A manager sees new
  rows at its next `wrk status`, and nobody reads the note unless asked. Give the
  operator a line to type into the manager's pane, for example: "Read
  `<reports>/triage-YYYY-MM-DD.md`. Have the scribe file what is listed under Unfiled,
  and decide the contradictions." Without a scribe role, say what falls to the operator;
- what you could not see: no board, files not read, cited files you could not open.

Then stay available for questions about the result. If the operator asks for a change to
the note, write a new file with the next free name; the note that exists stays as it is.
