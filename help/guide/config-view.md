# The Config view

**Config** in the left menu shows every YAML file that configures solWrk, and lets you
change each one as a form or as text.

## Three layers

| Layer | File | What it is for |
|-------|------|----------------|
| **General** | `config/solwrk.yaml` in the solWrk folder | App settings that are the same on every host. The file is kept in git with solWrk. |
| **Local** | `~/.config/solwrk/config.yaml` | App settings of this host only. **Keyboard shortcuts** (`shortcuts.yaml`) is in this layer as well. Other YAML files in that folder are listed too. |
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

A form shows the keys in sections, one card per section. A workload file has one card
for each role inside the **Roles** section.

- The **list at the left** of the form names the sections, each with the number of its
  settings, and the roles of a workload file. Select an entry to go to that card. The
  list marks the card you are at.
- The **search field** above the list keeps the settings whose label, key or description
  has the text you type, and hides the rest. A section whose title matches stays whole,
  and so does a role whose id matches. Clear the field to see everything again.
- In a narrow panel the list is not shown; the search field stays, above the form.

A list field takes one entry per line. A field for a long text, like the boot turn of a
role, uses the width of its card and can be made taller at its lower right corner.

A **model** field is a list of the models you can choose. Which models it offers depends
on the **model source**:

1. In the app settings (**Models**), choose the source for every workload: **Claude
   Code** or **Local model**. For the local source, the same group has the address of
   the local model server and the default local model.
2. In a workload file, **Defaults > Model source** can choose another source for that
   workload. Not set, the app setting applies; the field shows which one that is.
3. In **Defaults > Model** and in the **Model** field of each role, choose a model of
   that source. For the local source the list is what the server lists at that moment,
   with the size of each model. **Other…** lets you type a name that is not in the list.

If the local server does not answer, the form says so below the field, and a name can
still be typed. A model that is set but is not among the local server's models gets a
note. The details are in [Models](../reference/configuration.md#models).

A form change keeps the comments and the order of the keys. It may change the layout of
the file in small ways: a comment that follows a value on the same line can move to the
next line, and spaces inside `[ ]` and `{ }` can change. An edit in the YAML view is
saved exactly as you typed it.

A local YAML file other than `config.yaml` and `shortcuts.yaml` has no form. solWrk does
not read such a file; it is shown so that you can keep host settings of your own beside
the app's.

## Keyboard shortcuts

**Keyboard shortcuts** in the Local group is the page that changes the cockpit's
shortcuts. Its form lists every command, in groups, with the combos it has now.

- **Record** (or **Record new**) waits for you to press a combo and gives it to the
  command in place of what it had. **Add another** keeps what it had; a command can have
  three. Esc cancels.
- **×** removes one combo, **Clear** all of a command's. **Reset** gives a command its
  default again; **Reset all** does so for every command.
- A command that differs from its default has a blue bar and the mark **changed**.
- The moment you press a combo it is checked. If another command has it, the page names
  that command and offers **Move it here**. A combo that cannot work is refused with the
  reason: a key without Ctrl, Alt or Super, or one the browser keeps. A combo that works
  at a price is accepted and the price stays written under it.
- The box at the top filters the list by a command's name or by a combo.

The form edits `shortcuts.yaml` like the other forms edit their files: the YAML view
shows the same text, the backend checks it again, and nothing is in force until **Save**.
After a save the new shortcuts hold at once, without a reload, in every browser.
[Keyboard shortcuts](shortcuts.md) explains the defaults and the rules;
[Configuration](../reference/configuration.md) has the file's format.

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
- A local `config.yaml` or `shortcuts.yaml` that does not exist yet is created by
  **Create**, readable by you only.

## When a change takes effect

| What you saved | When it is in force |
|----------------|---------------------|
| General or Local settings | At once. The cockpit is not restarted. The two terminal settings apply to panels opened after the change. |
| The keyboard shortcuts | At once, in this browser. Another browser that has the cockpit open gets them when its page is loaded again. |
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
| Start from | What the file holds at first: a manager with a worker and a board, one agent, or shells only. The fourth choice, **An interview with Claude**, writes no file itself; see below. |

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

**An interview with Claude** under **Start from** hands the work to the `new-workload`
skill. The button becomes **Start the interview**. It spins the skill in a new terminal
whose session starts in the folder of the dialog, with that folder as the skill's
**Save in** and the name as its **Workload name**, and opens the terminal as a panel.
The name may stay empty: the interview settles it. The skill asks what the team is for,
shows a summary, and writes `<folder>/<name>/workload.yaml` with its role prompts after
your yes. The other parameters of the skill (depth, shape) take the values saved in the
Skills view. The choice is shown only when the skill is in the `skills/` folder. If its
session runs already, the dialog opens that terminal and says so: stop it in the Skills
view to start again. See [new-workload](../skills/new-workload.md).

**Add an existing file** lists a workload file that is already on this machine. Give its
full path, or press **Browse…** to pick it: the picker walks the folders of the machine
solWrk runs on (not the one your browser runs on), starting at the folder of the path
already typed, or at the folder solWrk runs from. It shows subfolders and `.yaml`/`.yml` files;
hidden ones are left out. The three buttons at the top go up a folder, back to solWrk's folder, and home (**~**); each part of the path under them is a button to that folder; and clicking a file
puts its path in the field. The file must load as a workload. It is not copied or changed.

A workload created or added here stays in the menu, also when it is not running. It is
remembered in the same list as a workload started with `wrk up`. `wrk forget` takes it
off the list; the file stays.

## What the Config view cannot do

- It does not delete a workload or its folder. Take it off the list with `wrk forget`,
  and delete the folder yourself.
- It does not change the port, the access token or the service unit. See
  [Configuration](../reference/configuration.md) and
  [Running as a service](service.md).
