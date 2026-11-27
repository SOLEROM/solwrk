# solWrk — planSkills: skills to add

**Status:** proposals, rewritten on 2026-11-27 against the code as it was then. Numbers 1
to 9 were built on 2026-11-27; 10 and 11 are not decided. The four candidates of the old
list (moved from `planFeatures.md` section 16 on 2026-11-26) are kept as numbers 1, 2, 4
and 6.

The Skills view ships ten skills: `new-workload`, and the nine built from this list. Each
candidate below is one more folder in `skills/` with a `SKILL.md`: mostly prompt writing,
size **S–M** each.

**How to use it.** Mark one box in each `Decision` line. The order inside a group is my
order of value. My picks for a first batch are marked **★**: 1, 3, 5, 7 and 10.

## What all of them share

- **The workload is a `path` parameter.** A skill works in the folder it starts in and in
  a folder given as a `path` parameter, so every skill for an existing workload takes the
  workload's folder that way. No code change is needed for this.
- **One small runner change for the board skills (4, 5, 6, 7).** `wrk task`, `wrk next`
  and `wrk fold` take no workload argument (`runner/src/cli.ts` reads `$WRK_FILE` or the
  current folder), and a skill starts outside the workload. A pre-approved
  `Bash(wrk task *)` cannot carry a `cd`. Either the three commands get a workload
  argument like `wrk status` has, or these skills ask for approval on each board command.
  - Decision: [x] add the workload argument  [ ] live with the approvals
  - Built 2026-11-27 as `--workload`.

## A. Build and change a team

### 1. review-workload ★ (was 4)

Read-only check of one workload beyond `wrk check`: state keys the built-in prompts need,
unknown template variables, boot turns that start work, tools wider than the role needs,
board columns outside `fields`, a `name_prefix` that collides with a known workload.
It ends with a list ordered by severity and the exact line to change; it edits nothing.

- Decision: [x] build  [ ] skip  [ ] later
- Built 2026-11-27.

### 2. add-role (was 1)

Short interview, then one new role in an existing `workload.yaml` with its prompt file and
boot turn, checked with `wrk check`. The cockpit already adds and removes fronts; this
covers what it cannot: a scribe, an explainer, a shell with a command, a second worker kind.

- Decision: [x] build  [ ] skip  [ ] later
- Built 2026-11-27.

### 3. tune-prompt ★ (was 2)

Improves one role's prompt from evidence: it reads the prompt, the boot turn, the role's
findings and reports, and the output log when `output_log` is on, and names where the
agent went off its rules. It shows the proposed change as a diff and writes after a yes.

- Decision: [x] build  [ ] skip  [ ] later
- Built 2026-11-27.

## B. Run the board

### 4. plan-board ★ in spirit, after the runner change

Turns an objective into board tasks: id, title, front, priority, `depends_on` and an
`acceptance` line each, shown as a table before anything is appended with `wrk task`.
`new-workload` leaves the board empty, so this is the missing step before the first `wrk up`.

- Decision: [x] build  [ ] skip  [ ] later
- Built 2026-11-27.

### 5. groom-board ★

Finds what rots on a ledger: tasks claimed by a role that is not up, `blocked` tasks whose
dependencies are done, dependency loops, missing `acceptance`, duplicates, malformed rows.
Read-only by default; a `fix` parameter lets it append the correcting rows after a yes.

- Decision: [x] build  [ ] skip  [ ] later
- Built 2026-11-27.

### 6. status-report (was 3)

Folds the board and reads the findings and reports of a period, then writes one dated
report into the `reports` state folder: done, in progress, blocked and why, what needs you.
Parameters for the period and the length (five lines for chat, or a full page).

- Decision: [x] build  [ ] skip  [ ] later
- Built 2026-11-27.

## C. Look after the knowledge

### 7. triage-findings ★

Goes through a workload's findings folder: groups duplicates, lists what contradicts what,
marks what is unfiled (the Findings panel already counts those) and proposes a board task
for each finding that asks for work. For teams without a scribe, or with a slow one.

- Decision: [x] build  [ ] skip  [ ] later
- Built 2026-11-27.

### 8. handoff

Before `wrk down`: writes a handoff note per Claude role into `reports` (what it held,
what is half done, what the next session must read first), from the board and the output
log. A stopped role loses its conversation; this is what the next boot turn can point at.

- Decision: [x] build  [ ] skip  [ ] later
- Built 2026-11-27.

## D. Diagnose and extend

### 9. why-stuck

Explains one role that exited, hangs or keeps asking: reads `wrk status`, the role's
output log, the workload file and `help/reference/troubleshooting.md`, and answers with
the likely cause and the command or the line to change. Read-only; best with `output_log`.

- Decision: [x] build  [ ] skip  [ ] later
- Built 2026-11-27.

### 10. new-skill ★

Interviews you about a job, then writes a valid `skills/<id>/SKILL.md`: front matter
inside the limits of `shared/src/skills.ts` (16 parameters, key and tool patterns, the
three permission modes), the narrowest `tools` list, and a body shaped like `new-workload`.

- Decision: [ ] build  [ ] skip  [ ] later

### 11. adopt-project

`new-workload` for a folder that already has code: it reads the repository first and
proposes fronts from its parts, shells for the test watcher and the logs, and `root`
pointing at the project, so the interview is a few corrections instead of twelve questions.
Could also be a `project` parameter of `new-workload` instead of a skill of its own.

- Decision: [ ] build  [ ] as a parameter of new-workload  [ ] skip  [ ] later

## Considered and left out

- **Clone a workload as a template.** A copy of the folder and a new `name` do it;
  `new-workload` can already be told "like docs-km".
- **Tighten tools and permissions.** Part of review-workload (1), not a skill of its own.
- **Layouts and shortcuts helpers.** The cockpit has forms for both; an agent adds nothing.
