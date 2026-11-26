# The Config view

**Config** in the left menu shows every YAML file that configures solWrk, and lets you
change each one as a form or as text.

## Three layers

| Layer | File | What it is for |
|-------|------|----------------|
| **General** | `config/solwrk.yaml` in the solWrk folder | App settings that are the same on every host. The file is kept in git with solWrk. |
| **Local** | `~/.config/solwrk/config.yaml` | App settings of this host only. Other YAML files in that folder are listed too. |
| **Workloads** | each `workload.yaml` | One team: its roles, board, state folders and layouts. |

General and Local use the same keys. For a number, the local value replaces the general
one. For a list, the local entries are added to the general ones. A key that is in
neither file has its built-in default. The keys are in
[Configuration](../reference/configuration.md).

The Workloads group lists every workload file the cockpit knows, also one that does not
load. A file with a mistake has a red `!`; open it to see the reason and correct it.

## Form and YAML

The **Form / YAML** switch above the file selects how you edit it. Both edit the same
text, so you can change between them at any time.

- **Form**: one field per key, with a description. A key that is written in the file has
  a blue bar at its left and a **remove** button. Remove takes the key out of the file,
  so that the default applies again.
- **YAML**: the file as text, with line numbers. Tab indents by two spaces.

A list field takes one entry per line.

A form change keeps the comments and the order of the keys. It may change the layout of
the file in small ways: a comment that follows a value on the same line can move to the
next line, and spaces inside `[ ]` and `{ }` can change. An edit in the YAML view is
saved exactly as you typed it.

A local YAML file other than `config.yaml` has no form. solWrk does not read such a file;
it is shown so that you can keep host settings of your own beside the app's.

## Checking and saving

A moment after each change the cockpit checks the text. A problem is shown above the
editor, with the line where one is known, and **Save** is off until it is corrected.
The check is the one `wrk` itself uses for a workload file, so a file that saves also
loads.

**Save** (or Ctrl+S) writes the file. **Discard changes** returns to the file on disk.

- A file with unsaved changes has an orange dot in the tree. The changes are kept while
  you look at another file or another view. They are lost when you reload the browser
  page.
- If the file was changed on disk after you opened it, the save is refused. Use
  **Discard changes** to load the new version, then repeat your change.
- A local `config.yaml` that does not exist yet is created by **Create**, readable by
  you only.

## When a change takes effect

| What you saved | When it is in force |
|----------------|---------------------|
| General or Local settings | At once. The cockpit is not restarted. The two terminal settings apply to panels opened after the change. |
| A workload file | The menu shows the new roles at once. A role that is running keeps the settings it was started with: restart it to apply the change. |

Do not change a workload's `name` while its roles run. The tmux sessions carry the old
name, so the cockpit would list them under **Other terminals**. Stop the workload first.

## A new workload

**+ New workload…** under the Workloads group opens a dialog with two choices.

**Create a new one** makes a folder with a `workload.yaml` in it:

| Field | Meaning |
|-------|---------|
| Name | The workload's name, and the name of its folder. Letters, digits, `-` and `_`. |
| Folder to create it in | Where the workload's folder is made. A full path, or one that starts with `~/`. This folder must exist. |
| Start from | What the file holds at first: a manager with a worker and a board, one agent, or shells only. |

The result is `<folder>/<name>/workload.yaml`. The dialog shows the path before you
create it. The new file opens in the editor, where you define its roles. Nothing is
started: start the roles from the Workloads menu when the file is as you want it.

The folder field starts as the setting `workloads_dir` ("Folder for new workloads").
Without that setting it is the `workloads` folder of solWrk, which is in git. To keep
your own teams elsewhere, set `workloads_dir` in the Local settings, for example to
`~/teams`, or type another folder in the dialog. solWrk creates the `workloads_dir`
folder if it is missing; any other folder you type must exist already.

Nothing is overwritten: if a folder of that name is already there, or a workload of
that name is already listed, the dialog says so and creates nothing.

**Add an existing file** lists a workload file that is already on this machine. Give its
full path. The file must load as a workload. It is not copied or changed.

A workload created or added here stays in the menu, also when it is not running. It is
remembered in the same list as a workload started with `wrk up`. `wrk forget` takes it
off the list; the file stays.

## What the Config view cannot do

- It does not delete a workload or its folder. Take it off the list with `wrk forget`,
  and delete the folder yourself.
- It does not change the port, the access token or the service unit. See
  [Configuration](../reference/configuration.md) and
  [Running as a service](service.md).
