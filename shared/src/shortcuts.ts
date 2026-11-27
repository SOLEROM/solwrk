// The cockpit's commands and their keyboard shortcuts. Pure, and free of Node code: the
// key handler, the command palette, the Config view's page and the backend's check of
// `shortcuts.yaml` all read this one list.
//
// The defaults are few and all of one kind, Ctrl+Shift with a letter or an arrow. A terminal
// sends the same byte for Ctrl+Shift+K as for Ctrl+K, so no program in a terminal can have a
// key of its own there that the cockpit would take away; plain Ctrl+K still reaches it.
// The letters leave out what a browser keeps (T, N, W, in Firefox P), the terminal's copy
// and paste (C, V), the browser's tools and reload (I, J, R), what Claude Code binds
// (B), and what Linux input methods take (U, E). help/guide/shortcuts.md gives the
// reason for each one.
import { comboProblem, normalizeCombo } from './keycombo.js';
import { WORKLOAD_SKILLS } from './skillstart.js';

export const COMMAND_GROUPS = ['Palette', 'Panels', 'Terminal', 'Views', 'Layouts', 'Team', 'Cockpit'] as const;
export type CommandGroup = (typeof COMMAND_GROUPS)[number];

export interface Command {
  id: string;
  group: CommandGroup;
  title: string;
  /** One sentence for the Config page and the manual. */
  desc: string;
  defaults: string[];
}

/** How many combos one command can have. */
export const MAX_PER_COMMAND = 3;

const c = (id: string, group: CommandGroup, title: string, desc: string, ...defaults: string[]): Command => ({ id, group, title, desc, defaults });

export const COMMANDS: Command[] = [
  c('palette.open', 'Palette', 'Command palette', 'Opens the list of all commands, roles and layouts: type to filter, Enter runs. The same combo closes it.', 'Ctrl+Shift+K'),
  c('palette.roles', 'Palette', 'Go to role…', 'Opens the palette with the roles and other terminals only: type a name, Enter opens the panel and puts the cursor in it.', 'Ctrl+Shift+O'),

  c('panel.next', 'Panels', 'Next panel', 'Moves the focus to the next panel, left to right and top to bottom, tabs included.', 'Ctrl+Shift+ArrowRight'),
  c('panel.prev', 'Panels', 'Previous panel', 'Moves the focus to the panel before.', 'Ctrl+Shift+ArrowLeft'),
  c('panel.maximize', 'Panels', 'Maximize or restore the panel', 'Lets the focused panel fill the workspace, or puts the arrangement back.', 'Ctrl+Shift+M'),
  c('panel.hide', 'Panels', 'Hide the panel', 'Takes the focused panel out of the layout and keeps its place; nothing is stopped.', 'Ctrl+Shift+H'),
  c('panel.showHidden', 'Panels', 'Show the hidden panels', 'Puts every hidden panel of this workload back where it was.'),
  c('panel.close', 'Panels', 'Close the panel', 'Closes the focused panel. A terminal only detaches; the role keeps running.'),

  c('terminal.find', 'Terminal', 'Find in the terminal', 'Opens the find bar of the focused terminal, which searches its whole history.', 'Ctrl+Shift+F'),
  c('terminal.copyScreen', 'Terminal', 'Copy the screen', 'Puts what the focused terminal shows on the clipboard.'),
  c('terminal.newShell', 'Terminal', 'New shell', 'Starts a shell in a new tmux session under "Other terminals" and opens it.'),

  c('view.workloads', 'Views', 'Show the terminals', 'Leaves Skills, Config or Help and shows the workspace with its panels.'),
  c('view.board', 'Views', 'Open the board', 'Opens the task board of the workload that is shown.', 'Ctrl+Shift+G'),
  c('view.flow', 'Views', 'Open the flow view', 'Opens the picture of who messages whom in the workload that is shown.'),
  c('view.roles', 'Views', 'Open the roles view', 'Opens the definition of every role of the workload that is shown: its parameters, boot turn and prompt.'),
  c('view.search', 'Views', 'Search the state folders', 'Opens a files panel and puts the cursor in its search box.'),
  c('view.skills', 'Views', 'Open Skills', 'Shows the Skills view.'),
  c('view.config', 'Views', 'Open Config', 'Shows the Config view.'),
  c('view.help', 'Views', 'Open Help', 'Shows the manual.'),
  c('view.shortcutsHelp', 'Views', 'Help: keyboard shortcuts', 'Opens the manual page with the keyboard drawings.'),
  c('view.shortcutsConfig', 'Views', 'Change keyboard shortcuts', 'Opens the shortcuts page of the Config view.'),

  c('layout.preset1', 'Layouts', 'Layout 1 of the bottom bar', 'Applies the first built-in layout of the workload (Manager focus, unless the workload file names its own).'),
  c('layout.preset2', 'Layouts', 'Layout 2 of the bottom bar', 'Applies the second built-in layout (Worker grid).'),
  c('layout.preset3', 'Layouts', 'Layout 3 of the bottom bar', 'Applies the third built-in layout (All).'),
  c('layout.preset4', 'Layouts', 'Layout 4 of the bottom bar', 'Applies the fourth built-in layout (Knowledge).'),
  c('layout.manage', 'Layouts', 'Save or manage layouts…', 'Opens the list of your named layouts: save, replace, rename, delete.'),

  c('team.start', 'Team', 'Start all roles…', 'Asks, then starts every role of the workload that is shown.'),
  c('team.restart', 'Team', 'Restart all roles…', 'Asks, then restarts every running role of the workload that is shown.'),
  c('team.stop', 'Team', 'Stop all roles…', 'Asks, then stops every role of the workload that is shown.'),
  // The skills that are started for a workload, in the order of its Skills submenu: 'team.addRole' … 'team.handoff'.
  ...WORKLOAD_SKILLS.map((entry) => c(entry.command, 'Team', entry.label, entry.help)),

  c('notify.toggle', 'Cockpit', 'Notifications on or off', 'Turns the switch in the top bar.'),
  c('menu.toggle', 'Cockpit', 'Collapse or expand the left menu', 'Folds the left menu to a strip of icons, or unfolds it.'),
];

/** Every command id with its combos, as they are in force. */
export type Bindings = Record<string, string[]>;

const BY_ID = new Map(COMMANDS.map((command) => [command.id, command]));
export const commandOf = (id: string): Command | undefined => BY_ID.get(id);
const titleOf = (id: string): string => BY_ID.get(id)?.title ?? id;

export const defaultBindings = (): Bindings => Object.fromEntries(COMMANDS.map((command) => [command.id, [...command.defaults]]));

/** The bindings in force: the defaults, and for each command the file names, what the file says. */
export function mergeShortcuts(overrides: Bindings): Bindings {
  return Object.fromEntries(COMMANDS.map((command) => [command.id, [...(overrides[command.id] ?? command.defaults)]]));
}

const isMap = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Read the content of `shortcuts.yaml`:
 *
 *     bindings:
 *       palette.open: Ctrl+Shift+Space        # one combo
 *       view.help: [Ctrl+Alt+H, Ctrl+Alt+1]   # several
 *       panel.hide: []                        # none: the default is taken away
 *
 * A command the file does not name keeps its default. `errors` says what is wrong, one
 * line each; the backend saves a file only when there is none. `overrides` is what can be
 * used all the same: a wrong entry is left out, and a combo given twice stays with the
 * first command that has it, a command of the file before a default.
 */
export function checkShortcuts(raw: unknown): { overrides: Bindings; errors: string[] } {
  const errors: string[] = [];
  if (raw === undefined || raw === null) return { overrides: {}, errors };
  if (!isMap(raw)) return { overrides: {}, errors: ['the file must be a mapping with the key `bindings`'] };
  for (const key of Object.keys(raw)) if (key !== 'bindings') errors.push(`${key}: not a known key; the file has one key, \`bindings\``);
  const given = raw.bindings;
  if (given === undefined || given === null) return { overrides: {}, errors };
  if (!isMap(given)) return { overrides: {}, errors: [...errors, 'bindings: must be a mapping of command ids to key combos'] };

  const wanted: Bindings = {};
  for (const [id, value] of Object.entries(given)) {
    if (!BY_ID.has(id)) {
      errors.push(`bindings.${id}: there is no command with this id`);
      continue;
    }
    const list = value === null ? [] : typeof value === 'string' ? [value] : value;
    if (!Array.isArray(list) || !list.every((item) => typeof item === 'string')) {
      errors.push(`bindings.${id}: must be a key combo, a list of key combos, or [] for none`);
      continue;
    }
    const combos: string[] = [];
    let fine = true;
    for (const item of list as string[]) {
      const problem = comboProblem(item);
      if (problem?.level === 'error') {
        errors.push(`bindings.${id}: ${problem.text}`);
        fine = false;
        continue;
      }
      const combo = normalizeCombo(item) as string;
      if (!combos.includes(combo)) combos.push(combo);
    }
    if (combos.length > MAX_PER_COMMAND) {
      errors.push(`bindings.${id}: a command can have at most ${MAX_PER_COMMAND} combos`);
      continue;
    }
    if (fine) wanted[id] = combos;
  }

  // One combo, one command. The commands of the file come first, in the order of the list.
  const owner = new Map<string, string>();
  const overrides: Bindings = {};
  for (const command of COMMANDS) {
    if (!(command.id in wanted)) continue;
    overrides[command.id] = wanted[command.id].filter((combo) => {
      const other = owner.get(combo);
      if (other === undefined) {
        owner.set(combo, command.id);
        return true;
      }
      errors.push(`${combo} is given to two commands: "${titleOf(other)}" (${other}) and "${command.title}" (${command.id})`);
      return false;
    });
  }
  for (const command of COMMANDS) {
    if (command.id in wanted) continue;
    const kept = command.defaults.filter((combo) => {
      const other = owner.get(combo);
      if (other === undefined) {
        owner.set(combo, command.id);
        return true;
      }
      errors.push(`${combo} is given to "${titleOf(other)}" (${other}) but is still the default of "${command.title}" (${command.id}): give that command another combo, or none with \`${command.id}: []\``);
      return false;
    });
    if (kept.length !== command.defaults.length) overrides[command.id] = kept;
  }
  return { overrides, errors };
}

/** The command a combo runs, or null. */
export function commandFor(bindings: Bindings, combo: string): string | null {
  for (const command of COMMANDS) if (bindings[command.id]?.includes(combo)) return command.id;
  return null;
}

/** The command that has a combo, `except` not counted. */
export function ownerOf(bindings: Bindings, combo: string, except?: string): Command | null {
  const id = commandFor(except === undefined ? bindings : { ...bindings, [except]: [] }, combo);
  return id === null ? null : BY_ID.get(id) ?? null;
}

const same = (a: string[], b: string[]): boolean => a.length === b.length && a.every((combo, i) => combo === b[i]);

/** True when a command's combos are not its defaults. */
export const isChanged = (bindings: Bindings, id: string): boolean => !same(bindings[id] ?? [], BY_ID.get(id)?.defaults ?? []);

/** What the file must say for a command to have these combos: undefined when they are its defaults, so the key is left out. */
export const valueFor = (id: string, combos: string[]): string[] | undefined => (same(combos, BY_ID.get(id)?.defaults ?? []) ? undefined : combos);

export interface RecordProblem { level: 'error' | 'warn' | 'conflict'; text: string; /** With `conflict`: the command that has the combo now. */ owner?: string }

/** What to say when `combo` was pressed as a new shortcut of command `id`: refused, taken by another command, or a warning. */
export function recordProblem(bindings: Bindings, id: string, combo: string): RecordProblem | null {
  const problem = comboProblem(combo);
  if (problem?.level === 'error') return problem;
  const other = ownerOf(bindings, combo, id);
  if (other) return { level: 'conflict', owner: other.id, text: `${combo} is the shortcut of "${other.title}".` };
  return problem;
}
