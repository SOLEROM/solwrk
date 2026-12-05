# Keyboard shortcuts

The cockpit can be used without the mouse. There is one thing to remember: **Ctrl+Shift+K**
opens the **command palette**, and everything else can be typed there. A few more
shortcuts go straight to what is used most.

The drawings on this page show the **defaults**. If you changed a shortcut, the section
"The shortcuts in force here" further down shows what holds in your cockpit.

## The defaults

All defaults are held with **Ctrl** and **Shift**. They work while a terminal has the
focus, and in every other place of the cockpit.

```keyboard
title: The default shortcuts: hold Ctrl and Shift
hold: Ctrl+Shift
K: Command palette
O: Go to role…
F: Find in the terminal
ArrowRight: Next panel
ArrowLeft: Previous panel
M: Maximize or restore the panel
H: Hide the panel
G: Open the board
```

| Keys | What happens |
|------|--------------|
| `Ctrl+Shift+K` | The command palette opens. The same keys close it. |
| `Ctrl+Shift+O` | The palette opens with the roles only: type a part of a name, press Enter, and the cursor is in that role's terminal. |
| `Ctrl+Shift+→` and `Ctrl+Shift+←` | The focus moves to the next panel or the one before: left to right, then top to bottom, tabs included, and around at the end. Held down, it repeats. |
| `Ctrl+Shift+M` | The focused panel fills the workspace; again, and the arrangement is back. |
| `Ctrl+Shift+H` | The focused panel is hidden. It keeps its place, and nothing is stopped; see [Hide and close](cockpit.md#hide-and-close). |
| `Ctrl+Shift+F` | The find bar of the focused terminal opens; see [Find in a terminal](cockpit.md#find-in-a-terminal). |
| `Ctrl+Shift+G` | The task board of the workload opens ("go to the board"). |

## The command palette

Press `Ctrl+Shift+K` and type. The list holds every command of the table below, every
role and other terminal, the workloads, the layouts of the bottom bar and your named
layouts, the state folders, and the panels that are hidden.

```keyboard
title: Inside the palette: no key is held
hold: none
ArrowUp: The row above (around at the top)
ArrowDown: The row below (around at the bottom)
PageUp: Eight rows up
PageDown: Eight rows down
Enter: Run the selected row
Escape: Close, and nothing happens
```

- **What you type** is looked for in the names. Every word must fit, in any order:
  `panel hide` finds "Hide the panel". A name that starts with what you typed comes
  first, then a word that starts with it, then a name that holds it. When no part fits,
  the letters in order are enough: `wgw` finds `wrk-gateway`. The words under a name
  (`role · demo · idle`) are searched too, after the names.
- **Each row shows its shortcut** at the right, if it has one. That is the place to learn
  them.
- **Enter runs** the selected row; a click does the same. **Esc** closes the palette. A
  click outside it closes it too.
- **The focus goes back** to where it was before the palette opened, so after Esc you type
  into the same terminal again. A command that moves the focus (a jump to a role, the
  next panel) moves it from there.
- A command that asks before it acts still asks: **Start all roles…**, **Restart all
  roles…** and **Stop all roles…** show the same question as the workload's menu.
- A command that cannot do anything now says why in a short note, for example
  "The panel that has the focus is not a terminal."

`Ctrl+Shift+O` is the same palette with the roles and other terminals only. The roles of
the workload that is shown come first. A role of another workload shows that workload,
then opens the role's panel.

## Every command

A command without a default has no shortcut until you give it one. It is always in the
palette.

| Group | Command | Default | What it does | Id |
|-------|---------|---------|--------------|----|
| Palette | Command palette | `Ctrl+Shift+K` | Opens the list of all commands, roles and layouts: type to filter, Enter runs. The same combo closes it. | `palette.open` |
| Palette | Go to role… | `Ctrl+Shift+O` | Opens the palette with the roles and other terminals only: type a name, Enter opens the panel and puts the cursor in it. | `palette.roles` |
| Panels | Next panel | `Ctrl+Shift+ArrowRight` | Moves the focus to the next panel, left to right and top to bottom, tabs included. | `panel.next` |
| Panels | Previous panel | `Ctrl+Shift+ArrowLeft` | Moves the focus to the panel before. | `panel.prev` |
| Panels | Maximize or restore the panel | `Ctrl+Shift+M` | Lets the focused panel fill the workspace, or puts the arrangement back. | `panel.maximize` |
| Panels | Hide the panel | `Ctrl+Shift+H` | Takes the focused panel out of the layout and keeps its place; nothing is stopped. | `panel.hide` |
| Panels | Show the hidden panels | none | Puts every hidden panel of this workload back where it was. | `panel.showHidden` |
| Panels | Close the panel | none | Closes the focused panel. A terminal only detaches; the role keeps running. | `panel.close` |
| Terminal | Find in the terminal | `Ctrl+Shift+F` | Opens the find bar of the focused terminal, which searches its whole history. | `terminal.find` |
| Terminal | Copy the screen | none | Puts what the focused terminal shows on the clipboard. | `terminal.copyScreen` |
| Terminal | New shell | none | Starts a shell in a new tmux session under "Other terminals" and opens it. | `terminal.newShell` |
| Views | Show the terminals | none | Leaves Skills, Config or Help and shows the workspace with its panels. | `view.workloads` |
| Views | Open the board | `Ctrl+Shift+G` | Opens the task board of the workload that is shown. | `view.board` |
| Views | Open the flow view | none | Opens the picture of who messages whom in the workload that is shown. | `view.flow` |
| Views | Open the roles view | none | Opens the definition of every role of the workload that is shown: its parameters, boot turn and prompt. | `view.roles` |
| Views | Search the state folders | none | Opens a files panel and puts the cursor in its search box. | `view.search` |
| Views | Open Skills | none | Shows the Skills view. | `view.skills` |
| Views | Open Config | none | Shows the Config view. | `view.config` |
| Views | Open Help | none | Shows the manual. | `view.help` |
| Views | Help: keyboard shortcuts | none | Opens the manual page with the keyboard drawings. | `view.shortcutsHelp` |
| Views | Change keyboard shortcuts | none | Opens the shortcuts page of the Config view. | `view.shortcutsConfig` |
| Layouts | Layout 1 of the bottom bar | none | Applies the first built-in layout of the workload (Manager focus, unless the workload file names its own). | `layout.preset1` |
| Layouts | Layout 2 of the bottom bar | none | Applies the second built-in layout (Worker grid). | `layout.preset2` |
| Layouts | Layout 3 of the bottom bar | none | Applies the third built-in layout (All). | `layout.preset3` |
| Layouts | Layout 4 of the bottom bar | none | Applies the fourth built-in layout (Knowledge). | `layout.preset4` |
| Layouts | Save or manage layouts… | none | Opens the list of your named layouts: save, replace, rename, delete. | `layout.manage` |
| Team | Start all roles… | none | Asks, then starts every role of the workload that is shown. | `team.start` |
| Team | Restart all roles… | none | Asks, then restarts every running role of the workload that is shown. | `team.restart` |
| Team | Stop all roles… | none | Asks, then stops every role of the workload that is shown. | `team.stop` |
| Team | Add a role… | none | Spins the add-role skill for the workload that is shown and opens its terminal; the skill interviews you, then writes one role into the workload file. | `team.addRole` |
| Team | Plan the board… | none | Spins the plan-board skill for the workload that is shown and opens its terminal; the skill turns an objective into tasks, shows them as a table, and appends them to the board after your yes. | `team.planBoard` |
| Team | Review workload… | none | Spins the review-workload skill for the workload that is shown and opens its terminal; the skill reads the workload file, the prompts and the board, then lists what to change, ordered by severity. It changes nothing. | `team.reviewWorkload` |
| Team | Tune a prompt… | none | Spins the tune-prompt skill for the workload that is shown and opens its terminal; the skill reads what one Claude role did, shows the smallest change to its prompt as a diff, and writes after your yes. | `team.tunePrompt` |
| Team | Why stuck… | none | Spins the why-stuck skill for the workload that is shown and opens its terminal; the skill explains one role that exited, hangs, keeps asking or does the wrong thing: the likely cause, the evidence, and the command to run or the line to change. It changes nothing. | `team.whyStuck` |
| Team | Groom the board… | none | Spins the groom-board skill for the workload that is shown and opens its terminal; the skill reports stale claims, tasks that can never be picked and malformed rows, with the command that corrects each. It appends a row only when its "Append the fixes" is on, after your yes. | `team.groomBoard` |
| Team | Triage findings… | none | Spins the triage-findings skill for the workload that is shown and opens its terminal; the skill groups the findings that say the same, lists contradictions and what is unfiled, and names the work that is not on the board. It writes a note or board rows only after your yes. | `team.triageFindings` |
| Team | Status report… | none | Spins the status-report skill for the workload that is shown and opens its terminal; the skill reads the board, the findings and the reports, then writes one dated report into the reports folder. | `team.statusReport` |
| Team | Handoff note… | none | Spins the handoff skill for the workload that is shown and opens its terminal; the skill reads what each Claude role held on the board, its findings and the end of its output log, then writes one dated handoff note into the reports folder after your yes. | `team.handoff` |
| Cockpit | Notifications on or off | none | Turns the switch in the top bar. | `notify.toggle` |
| Cockpit | Collapse or expand the left menu | none | Folds the left menu to a strip of icons, or unfolds it. | `menu.toggle` |

"Layout 1 to 4" are the built-in layouts in the order of the bottom bar. Your named
layouts have no commands of their own, because their names are yours: reach them through
the palette, where each one is a row `Layout: <name>`. Where you saved a layout in place
of a built-in one, "Layout 1 to 4" and the palette apply yours, as the bar does.

## The shortcuts in force here

```shortcuts
This part is drawn by the cockpit: it lists every command with the shortcut it has in
your cockpit now, and draws a keyboard for them when they differ from the defaults.
Open the page in the cockpit's Help view to see it.
```

## Why these keys

A terminal takes almost every key, and so do the programs in it. The defaults were chosen
so that nothing is taken away from them.

**Why Ctrl+Shift.** A terminal sends a program one byte for a Ctrl key, and the same byte
with or without Shift: `Ctrl+Shift+K` and `Ctrl+K` are both the byte 0x0B. So a program in
a terminal panel cannot have a key of its own on `Ctrl+Shift+K` that the cockpit would
take. Plain `Ctrl+K` still reaches the program. The cockpit takes a shortcut before the
terminal sees the key press, and lets every other key press through untouched: typing,
`Ctrl+C`, `Ctrl+R`, the arrows, `Esc`, `Tab`, and the tmux prefix `Ctrl+B` work as before.

**Why not the other families.**

| Family | Why it is not a default |
|--------|-------------------------|
| A key alone, or with Shift | It would swallow typing. Such a shortcut is refused. |
| Ctrl with a letter | The shell, Claude Code and tmux use these: `Ctrl+C`, `Ctrl+D`, `Ctrl+R`, `Ctrl+L`, `Ctrl+O`, `Ctrl+T`, `Ctrl+G`, `Ctrl+S`, `Ctrl+B` (the tmux prefix), and more. |
| Alt with a letter | Claude Code uses `Alt+P` (model), `Alt+T` (thinking), `Alt+O`; the shell uses `Alt+B`, `Alt+F`, `Alt+D`, `Alt+.` and the digits; a tiling window manager often takes Alt as well. |
| Super (Cmd on a Mac) | The desktop or the browser takes most of them before a page sees them. |
| Function keys | Programs in a terminal use them (htop, mc, editors), and the browser has F5, F11 and F12. |

**Why these letters.** Inside Ctrl+Shift some letters are not free:

| Combo | Who has it |
|-------|-----------|
| `Ctrl+Shift+T`, `Ctrl+Shift+N`, `Ctrl+Shift+W` | The browser: reopen a tab, a private window, close the window. A page never gets them. The same holds for `Ctrl+T`, `Ctrl+N`, `Ctrl+W`, `Ctrl+Tab` and `Ctrl+PageUp/PageDown`. These are refused when you record them. |
| `Ctrl+Shift+P` | Firefox opens a private window and does not hand the key to the page. In Chrome it works. This is why the palette is on `K` and not on the `P` of other tools. |
| `Ctrl+Shift+C`, `Ctrl+Shift+V` | Copy and paste in a terminal. |
| `Ctrl+Shift+I`, `Ctrl+Shift+J`, `Ctrl+Shift+R` | The browser's developer tools and its reload without cache. |
| `Ctrl+Shift+B` | Claude Code binds it (its brief view) where a terminal can tell it from `Ctrl+B`. The board is therefore on `G`. |
| `Ctrl+Shift+U`, `Ctrl+Shift+E` | Linux input methods: Unicode and emoji entry. They take the key before the browser. |
| `Ctrl+Shift+Q` | Chrome quits. |

**Why each default.**

| Default | Reason |
|---------|--------|
| `Ctrl+Shift+K` Command palette | `Ctrl+K` and `Cmd+K` are the palette key of many web tools. The browsers have nothing fixed on it: Chrome has no function there, and Firefox opens its web console only when the page does not take the key. |
| `Ctrl+Shift+O` Go to role… | The "go to" key of editors. The browsers open the bookmark manager with it only when the page does not take the key. |
| `Ctrl+Shift+F` Find in the terminal | Find, with Shift, as in a terminal program. It was the cockpit's first shortcut and stays. |
| `Ctrl+Shift+→`, `Ctrl+Shift+←` Next and previous panel | Arrows show the direction. tmux binds arrows only after its prefix; Claude Code uses `Shift` with arrows and `Ctrl` with up and down, not Ctrl+Shift with left and right. `Ctrl+PageDown`, the usual "next tab", belongs to the browser. |
| `Ctrl+Shift+M` Maximize | M for maximize. The browsers use it for a menu of their own only when the page does not take the key. |
| `Ctrl+Shift+H` Hide the panel | H for hide. |
| `Ctrl+Shift+G` Open the board | "Go to the board". `B` belongs to Claude Code and to the browser's bookmarks bar. |

What could not be checked: the cockpit was tested in Chromium. That Firefox hands
`Ctrl+Shift+K`, `O`, `M` and `H` to a page is how Firefox treats its shortcuts that are
not reserved, but it was not tried here. If one of them does not arrive in your browser,
give the command another combo.

## In a text field, in a dialog

- **In a text field** (the find bar, a search box, the Config forms) the shortcuts work,
  with one exception: a combo that the field needs itself is left to it. `Ctrl+Shift+←`
  and `Ctrl+Shift+→` select by word there, so they do not change the panel while the cursor
  is in a text field. The same holds for any shortcut you put on an arrow, Home, End,
  Backspace, Delete, Enter, Tab or Space, or on Ctrl with A, C, V, X, Y or Z.
- **While a dialog is open** (a question before a start or a stop, the layouts list, the
  sign-in) no shortcut acts. Esc and Enter are the dialog's own.
- **While the palette is open** only the two palette shortcuts act.
- **In Skills, Config and Help** the shortcuts work. A panel shortcut first returns to
  the terminals.

## Change the shortcuts

**Config › Keyboard shortcuts** lists every command in its group, with the combos it has.
The palette row **Change keyboard shortcuts** opens that page.

| Button | What it does |
|--------|--------------|
| **Record** / **Record new** | Waits for a key press and gives the command the combo you press, in place of what it had. Esc cancels. |
| **Add another** | The same, but the command keeps what it has. A command can have three combos. |
| **×** on a combo | Removes that one combo. |
| **Clear** | Leaves the command without a shortcut. |
| **Reset** | Gives the command its default again. It is shown on a command marked **changed**. |
| **Reset all** | Takes every change away. |

While a combo is recorded, this is checked at once:

- **Taken.** If another command has the combo, the page names that command and offers
  **Move it here**: the other command loses the combo, this one gets it.
- **Refused.** A key without Ctrl, Alt or Super, and a combo that a browser never hands to
  a page. The page says why and waits for another.
- **Warned.** A combo that works at a price is accepted, and the price stays written under
  it: for example `Ctrl+R` takes the history search away from the shell, and
  `Ctrl+Shift+P` does not work in Firefox.

A combo that the browser keeps for itself never reaches the page, so pressing it does
what the browser does with it (Ctrl+W closes the tab). Do not try those.

Nothing is in force until you press **Save**. Then it holds at once, without a reload, in
every browser that uses this cockpit: the shortcuts are stored on the host, not in the
browser. The file and its format are described in
[Configuration](../reference/configuration.md#the-keyboard-shortcuts). The page writes only
what differs from the defaults.

If the file is wrong (edited by hand), the cockpit does not break: a wrong entry is left
out and the rest holds; a file that cannot be read at all gives the defaults. The cockpit
says so once, and the Config page shows what is wrong.

## Keyboards and layouts

- **A letter is the letter printed on the key.** `Ctrl+Shift+M` is the key that types M on
  your layout, wherever it sits: on a French keyboard that is the key right of L. On a
  layout without Latin letters (Russian, Greek) the position counts: the key that is K on a
  US keyboard.
- **Digits and punctuation are positions**, named as on a US keyboard, because Shift and
  the layout change what these keys type. `Ctrl+Shift+Slash` is the key right of the
  period on a US keyboard, whatever it prints on yours. The drawings show a US keyboard;
  the defaults use only letters and arrows, which are the same on an ISO keyboard.
- **On a Mac** the defaults are the same keys: Control and Shift, not Cmd. The reasons
  above are about the Control key that a terminal sees, and Cmd with Shift belongs to the
  browser. The page and the palette show the Mac names (Control, Option, Cmd). A shortcut
  may use Cmd; it is written `Meta` in the file.

Back to [The cockpit](cockpit.md).
