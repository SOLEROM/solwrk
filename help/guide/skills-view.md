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

## The shipped skill: new-workload

`new-workload` interviews you about what you want a team to achieve and how you see the
team. Then it writes a `workload.yaml`, the role prompts and a short README into a new
folder, checks the file with `wrk check`, and puts it in the menu with `wrk add`. It
starts nothing.

| Parameter | Meaning |
|-----------|---------|
| Workload name | The id and folder name. Empty: settled in the interview. |
| Objective | What the team is for. Empty: the interview asks. |
| Team shape | A first idea: manager and workers, one agent, shells only, or decide in the interview. |
| Interview depth | `quick` (about 4 questions), `standard` or `deep`. |
| Write role prompts | On: a prompt file per role, shaped by your answers. Off: the built-in prompts. |
| Save in | The folder that gets the new workload's folder. Empty: the folder for new workloads from Config. |

When it is done, edit the result in Config > Workloads and start it from the Workloads
menu.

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
| `dir` | `solwrk` | Where the session starts: `solwrk` (the solWrk folder), `workloads` (the folder for new workloads) or `home`. |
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
