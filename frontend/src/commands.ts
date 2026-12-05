// What each command of shared/src/shortcuts.ts does in the cockpit, and the entries of the
// command palette: the commands, and the things that have names of their own (roles,
// terminals, workloads, layouts, state folders).
import type { PaletteEntry } from '../../shared/src/palette.js';
import type { LifecycleVerb, WorkloadView } from '../../shared/src/protocol.js';
import { COMMANDS, type Command } from '../../shared/src/shortcuts.js';
import { WORKLOAD_SKILLS } from '../../shared/src/skillstart.js';
import { teamTargets } from '../../shared/src/team.js';
import { showConfigFile } from './Config.js';
import {
  activePanelId, closePanel, cyclePanel, focusPanel, hidePanel, openBoard, openFiles, openFlow, openRoles, openTerminal, presetsOf,
  selectView, showAllHidden, switchWorkload, toggleMaximize,
} from './dock.js';
import { showHelpPage } from './Help.js';
import { applyBarLayout, applyLayout } from './Layouts.js';
import { overrideOf, ownLayouts } from '../../shared/src/namedlayouts.js';
import { toggleNotifications } from './notify.js';
import { startWorkloadSkill } from './skillstart.js';
import { askTeam, spinShell, store, toast, workloadById } from './store.js';
import { findIn } from './terminals.js';
import { copyScreen } from './Tree.js';

/** The manual page of the shortcuts, and their file in the Config view. */
export const SHORTCUTS_HELP = 'guide/shortcuts.md';
export const SHORTCUTS_FILE = { layer: 'local', id: 'shortcuts.yaml' } as const;

/** A command's work. A text is the reason why nothing was done; it is shown. */
type Run = () => string | void;

const isTerminal = (id: string): boolean => !/^(board|flow|roles|files|log|assist):/.test(id);
const shownWorkload = (): WorkloadView | undefined => {
  const workload = workloadById(store.getState().activeWorkload);
  return workload && !workload.error ? workload : undefined;
};
const NO_WORKLOAD = 'No workload is shown: choose one in the left menu first.';

/** The panel the dock has active, once the workspace is what is shown. */
function panelInFocus(): string | null {
  if (store.getState().assist) selectView(null);
  return activePanelId();
}
const withPanel = (act: (id: string) => string | void): Run => () => {
  const id = panelInFocus();
  return id === null ? 'No panel is open.' : act(id);
};
const withTerminal = (act: (id: string, name: string) => string | void): Run => withPanel((id) => {
  if (!isTerminal(id)) return 'The panel that has the focus is not a terminal.';
  const state = store.getState();
  const name = state.snapshot?.workloads.flatMap((w) => w.roles).find((r) => r.terminalId === id)?.id
    ?? state.snapshot?.others.find((o) => o.terminalId === id)?.session ?? id;
  return act(id, name);
});
const withWorkload = (act: (workload: WorkloadView) => string | void): Run => () => {
  const workload = shownWorkload();
  return workload ? act(workload) : NO_WORKLOAD;
};
const preset = (n: number): Run => withWorkload((workload) => {
  const one = presetsOf(workload)[n];
  if (!one) return `${workload.id} has no layout ${n + 1} on the bottom bar.`;
  selectView(null);
  applyBarLayout(workload, one); // the user's layout saved over it, if there is one
});
const team = (verb: LifecycleVerb): Run => withWorkload((workload) => {
  if (workload.id in store.getState().team) return `A team-wide action is under way on ${workload.id}. Wait until it has ended.`;
  if (teamTargets(verb, workload.roles).length === 0) return `No role of ${workload.id} is there to ${verb === 'up' ? 'start' : verb === 'down' ? 'stop' : 'restart'}.`;
  askTeam(verb, workload);
});
const cycle = (by: 1 | -1): Run => () => {
  if (store.getState().assist) { // back to the workspace first: the focus goes to the panel that had it
    selectView(null);
    const id = activePanelId();
    if (id) focusPanel(id);
    return id ? undefined : 'No panel is open.';
  }
  return cyclePanel(by) ? undefined : 'No panel is open.';
};

/** After a panel went away: the keyboard goes to the panel the dock made active, not to nowhere. */
function refocus(): void {
  const id = activePanelId();
  if (id) focusPanel(id);
}

/** Set by the app: fold or unfold the left menu. */
let menuToggle: () => void = () => undefined;
export const whenMenuToggle = (fn: () => void): void => { menuToggle = fn; };

/** Where the focus was when the palette opened: it goes back there. */
let focusBefore: HTMLElement | null = null;
export function openPalette(mode: 'all' | 'roles'): void {
  const { palette } = store.getState();
  if (palette === mode) {
    closePalette();
    return;
  }
  if (palette === null) focusBefore = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  store.setState({ palette: mode, menu: null });
}
/** Close the palette and give the focus back. `then` runs after that, so a command finds the focus where the user left it. */
export function closePalette(then?: () => void): void {
  const back = focusBefore;
  focusBefore = null;
  store.setState({ palette: null });
  if (back && back.isConnected && back !== document.body) back.focus();
  then?.();
}

const RUN: Record<string, Run> = {
  'palette.open': () => openPalette('all'),
  'palette.roles': () => openPalette('roles'),
  'panel.next': cycle(1),
  'panel.prev': cycle(-1),
  'panel.maximize': withPanel((id) => toggleMaximize(id)),
  'panel.hide': withPanel((id) => { hidePanel(id); refocus(); }),
  'panel.showHidden': () => {
    selectView(null);
    if (showAllHidden() === 0) return 'No panel is hidden.';
    refocus();
  },
  'panel.close': withPanel((id) => { closePanel(id); refocus(); }),
  'terminal.find': withTerminal((id) => findIn(id)),
  'terminal.copyScreen': withTerminal((id, name) => copyScreen(id, name)),
  'terminal.newShell': () => spinShell((made) => { openTerminal(made.terminalId, made.session); focusPanel(made.terminalId); }),
  'view.workloads': () => {
    selectView(null);
    const id = activePanelId();
    if (id) focusPanel(id);
  },
  'view.board': withWorkload((workload) => {
    if (!workload.board) return `${workload.id} has no board.`;
    openBoard(workload.id);
    focusPanel(`board:${workload.id}`);
  }),
  'view.flow': withWorkload((workload) => { openFlow(workload.id); focusPanel(`flow:${workload.id}`); }),
  'view.roles': withWorkload((workload) => { openRoles(workload.id); focusPanel(`roles:${workload.id}`); }),
  'view.search': withWorkload((workload) => {
    if (workload.state.length === 0) return `${workload.id} has no state folders to search.`;
    const open = store.getState().openPanels.find((id) => id.startsWith(`files:${workload.id}/`));
    if (open) { selectView(null); focusPanel(open); } else openFiles(workload.id, workload.state[0].key);
    // The box is drawn by the panel; it is there a moment after the panel is.
    window.setTimeout(() => {
      const boxes = Array.from(document.querySelectorAll<HTMLInputElement>('.state-search input'));
      (boxes.find((box) => box.offsetParent !== null) ?? boxes[0])?.focus();
    }, 150);
  }),
  'view.skills': () => selectView('skills'),
  'view.config': () => selectView('config'),
  'view.help': () => selectView('help'),
  'view.shortcutsHelp': () => { showHelpPage(SHORTCUTS_HELP); selectView('help'); },
  'view.shortcutsConfig': () => { showConfigFile(SHORTCUTS_FILE.layer, SHORTCUTS_FILE.id); selectView('config'); },
  'layout.preset1': preset(0),
  'layout.preset2': preset(1),
  'layout.preset3': preset(2),
  'layout.preset4': preset(3),
  'layout.manage': withWorkload(() => { selectView(null); store.setState({ menu: null, layoutsDialog: {} }); }),
  'team.start': team('up'),
  'team.restart': team('restart'),
  'team.stop': team('down'),
  // "Add a role…" to "Handoff note…": one command per skill that is started for a workload.
  ...Object.fromEntries(WORKLOAD_SKILLS.map((entry) => [entry.command, withWorkload((workload) => startWorkloadSkill(entry, workload))])),
  'notify.toggle': () => void toggleNotifications(),
  'menu.toggle': () => menuToggle(),
};

/** Run a command by its id. The reason why nothing happened, if so, is shown as a toast. */
export function runCommand(id: string): void {
  const why = RUN[id]?.();
  if (typeof why === 'string') toast(why, true);
}

export interface PaletteItem extends PaletteEntry {
  key: string;
  /** Shown small beside the title: what kind of thing the entry is. */
  hint: string;
  /** The command behind the entry, for its shortcut. */
  command?: Command;
  run: Run;
}

/** Open a role's or another terminal's panel in its workload and put the cursor in it. */
const jump = (workload: string | null, terminalId: string, title: string): Run => () => {
  const open = (): void => { openTerminal(terminalId, title); focusPanel(terminalId); };
  if (workload === null) open();
  else void switchWorkload(workload).then(open);
};

function roleItems(): PaletteItem[] {
  const { snapshot, activeWorkload } = store.getState();
  const workloads = (snapshot?.workloads ?? []).filter((w) => !w.error);
  const ordered = [...workloads.filter((w) => w.id === activeWorkload), ...workloads.filter((w) => w.id !== activeWorkload)];
  const state = (r: WorkloadView['roles'][number]): string => (r.attention ? 'needs you' : r.failure ? 'API error' : r.runtime === 'missing' ? 'not running' : r.runtime === 'exited' ? 'exited' : r.activity === 'unknown' ? 'up' : r.activity);
  return [
    ...ordered.flatMap((w) => w.roles.map((r): PaletteItem => ({
      key: `role:${r.terminalId}`, title: r.id, keywords: `role ${w.id} ${r.kind} ${r.name}`,
      hint: `role · ${w.id} · ${state(r)}`, run: jump(w.id, r.terminalId, r.id),
    }))),
    ...(snapshot?.others ?? []).map((o): PaletteItem => ({
      key: `other:${o.terminalId}`, title: o.session, keywords: `terminal other ${o.command}`,
      hint: `other terminal · ${o.command || 'tmux'}`, run: jump(null, o.terminalId, o.session),
    })),
  ];
}

function thingItems(): PaletteItem[] {
  const { snapshot, activeWorkload, namedLayouts, hiddenPanels } = store.getState();
  const workload = shownWorkload();
  const out: PaletteItem[] = [];
  if (workload) {
    const presets = presetsOf(workload);
    const mine = namedLayouts?.workload === workload.id ? namedLayouts.items : [];
    for (const p of presets) {
      // As on the bottom bar: a layout saved over a built-in one is what its name applies.
      const hint = overrideOf(p.name, mine) ? `your layout, in place of the built-in one · ${workload.id}` : `built-in layout · ${workload.id}`;
      out.push({ key: `preset:${p.name}`, title: `Layout: ${p.name}`, keywords: 'preset built-in', hint, run: () => { selectView(null); applyBarLayout(workload, p); } });
    }
    if (namedLayouts?.workload === workload.id) {
      for (const l of ownLayouts(mine, presets.map((p) => p.name))) {
        out.push({ key: `named:${l.name}`, title: `Layout: ${l.name}`, keywords: 'named saved yours', hint: `your layout · ${workload.id}`, run: () => { selectView(null); applyLayout(workload.id, l.name); } });
      }
    }
    for (const s of workload.state) {
      out.push({ key: `files:${s.key}`, title: `Files: ${s.key}`, keywords: `state folder ${s.rel}`, hint: `state folder · ${s.rel}`, run: () => openFiles(workload.id, s.key) });
    }
    for (const id of hiddenPanels) {
      const role = workload.roles.find((r) => r.terminalId === id);
      if (role) out.push({ key: `hidden:${id}`, title: `Show hidden panel: ${role.id}`, keywords: 'unhide', hint: 'hidden panel', run: jump(workload.id, id, role.id) });
    }
  }
  for (const w of snapshot?.workloads ?? []) {
    if (!w.error && w.id !== activeWorkload) out.push({ key: `workload:${w.id}`, title: `Workload: ${w.id}`, keywords: 'switch team', hint: 'show this workload and its panels', run: () => void switchWorkload(w.id) });
  }
  return out;
}

/** The entries of the palette, in the order they are listed before anything is typed. */
export function paletteItems(mode: 'all' | 'roles'): PaletteItem[] {
  if (mode === 'roles') return roleItems();
  const commands = COMMANDS.filter((command) => !command.id.startsWith('palette.') || command.id === 'palette.roles')
    .map((command): PaletteItem => ({ key: command.id, title: command.title, keywords: `${command.group} ${command.desc}`, hint: command.group, command, run: () => runCommand(command.id) }));
  return [...commands, ...roleItems(), ...thingItems()];
}
