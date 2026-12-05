// Cockpit state. The registry snapshot comes from the backend; everything else is view state.
import { create } from 'zustand';
import type { LayoutSave } from '../../shared/src/layouthint.js';
import type { NamedLayoutInfo } from '../../shared/src/namedlayouts.js';
import type { FrontRemoved, LifecycleResult, LifecycleVerb, NewTerminal, OtherTerminal, RoleView, ServerEvent, ShortcutsView, Snapshot, TeamResult, UiSettings, WorkloadView } from '../../shared/src/protocol.js';
import { defaultBindings, type Bindings } from '../../shared/src/shortcuts.js';
import { baseOf } from '../../shared/src/fronts.js';
import { teamQuestion, teamSummary } from '../../shared/src/team.js';
import { api, openSocket } from './api.js';

/** An entry of the context menu. With `items` it opens a submenu beside it and has no `run` of its own. */
export interface MenuItem { label: string; run?: () => void; danger?: boolean; disabled?: boolean; separator?: boolean; items?: MenuItem[] }
/** The layouts saved under a name for one workload, as the bottom bar lists them. `error`: why the list could not be fetched. */
export interface NamedLayouts { workload: string; items: NamedLayoutInfo[]; error: string | null }
/** The open "Layouts" dialog: optionally with one layout's row already in a mode. */
/** `builtin`: asking whether the current arrangement shall replace the built-in layout `name`. */
export interface LayoutsDialog { name?: string; mode?: 'rename' | 'update' | 'delete' | 'builtin' }
export interface Confirm { title: string; text: string; action: string; danger: boolean; run: () => void }
/** A result that needs reading: what a team-wide action did role by role, when a part of it failed. */
export interface Report { title: string; lines: { text: string; bad: boolean }[] }
/** A team-wide action under way on a workload. `total` is null until the runner has said how many roles it takes. */
export interface TeamRun { verb: LifecycleVerb; done: number; total: number | null }

interface State {
  snapshot: Snapshot | null;
  signedIn: boolean;
  link: 'connecting' | 'live' | 'lost';
  activeWorkload: string | null;
  openPanels: string[];
  /** Panels hidden from the shown workspace: not in the layout, but marked in the tree and put back where they were. */
  hiddenPanels: string[];
  focusedPanel: string | null;
  /** How the last save of the panel arrangement ended; the bottom bar shows it. */
  layoutSave: LayoutSave;
  /** The named layouts of the shown workload; null until they were asked for. */
  namedLayouts: NamedLayouts | null;
  layoutsDialog: LayoutsDialog | null;
  /** The assistant view (skills, config, help) covering the workspace, if any. */
  assist: string | null;
  /** The workload tree: `expandAll` lists every workload's rows, not only the shown one's; `folded` are the ones folded by hand. */
  tree: { expandAll: boolean; folded: string[] };
  /** The dialog that creates or adds a workload is open. */
  addingWorkload: boolean;
  menu: { x: number; y: number; items: MenuItem[] } | null;
  confirm: Confirm | null;
  report: Report | null;
  /** The team-wide actions under way, by workload. The tree marks the workload and holds its lifecycle entries back. */
  team: Record<string, TeamRun>;
  /** The "Add a front" dialog: the workload, and the role as the workload file writes it. */
  addingFront: { workload: string; base: string } | null;
  toast: { text: string; bad: boolean } | null;
  /** Settings the browser needs, from the app settings files. */
  ui: UiSettings;
  /** The keyboard shortcuts in force: the defaults until the backend has said what `shortcuts.yaml` changes. */
  shortcuts: Bindings;
  /** What is wrong in `shortcuts.yaml`; the Config page shows it. */
  shortcutErrors: string[];
  /** The command palette, when open: every entry, or the roles and terminals only. */
  palette: 'all' | 'roles' | null;
  set: (patch: Partial<State>) => void;
}

export const useStore = create<State>((set) => ({
  snapshot: null,
  signedIn: false,
  link: 'connecting',
  activeWorkload: null,
  openPanels: [],
  hiddenPanels: [],
  focusedPanel: null,
  layoutSave: { state: 'none' },
  namedLayouts: null,
  layoutsDialog: null,
  assist: null,
  tree: { expandAll: false, folded: [] },
  addingWorkload: false,
  menu: null,
  confirm: null,
  report: null,
  team: {},
  addingFront: null,
  toast: null,
  ui: { terminal_font_size: 13, terminal_scrollback: 2000 },
  shortcuts: defaultBindings(),
  shortcutErrors: [],
  palette: null,
  set: (patch) => set(patch),
}));

export const store = useStore;
export const workloadById = (id: string | null): WorkloadView | undefined =>
  store.getState().snapshot?.workloads.find((w) => w.id === id);
export function roleByTerminal(terminalId: string): { workload: WorkloadView; role: RoleView } | undefined {
  for (const workload of store.getState().snapshot?.workloads ?? []) {
    const role = workload.roles.find((r) => r.terminalId === terminalId);
    if (role) return { workload, role };
  }
  return undefined;
}

let toastTimer = 0;
export function toast(text: string, bad = false): void {
  window.clearTimeout(toastTimer);
  store.setState({ toast: { text, bad } });
  toastTimer = window.setTimeout(() => store.setState({ toast: null }), bad ? 9000 : 4000);
}

import { COLOR_FIELDS } from '../../shared/src/colors.js';

function applyColors(colors?: Record<string, string>): void {
  const root = document.documentElement;
  for (const f of COLOR_FIELDS) {
    root.style.setProperty(f.cssVar, colors?.[f.key] ?? f.def);
  }
}

/** Fetch the settings the browser needs. On failure the built-in values stay. */
export function loadUi(): void {
  api.get<UiSettings>('/api/settings').then((ui) => { store.setState({ ui }); applyColors(ui.colors); }, () => undefined);
}

/**
 * Fetch the keyboard shortcuts in force. Called at sign-in and after a save in the Config
 * view, so a change counts without a reload. On failure the ones in force stay.
 */
export function loadShortcuts(): Promise<void> {
  return api.get<ShortcutsView>('/api/shortcuts').then(
    (view) => {
      const was = store.getState().shortcutErrors;
      store.setState({ shortcuts: view.bindings, shortcutErrors: view.errors });
      if (view.errors.length > 0 && view.errors.join('\n') !== was.join('\n')) {
        toast(`Keyboard shortcuts: ${view.errors[0]}${view.errors.length > 1 ? `\n(and ${view.errors.length - 1} more)` : ''}\nOpen Config › Keyboard shortcuts to correct the file.`, true);
      }
    },
    () => undefined,
  );
}

/** File and board panels listen for this to reload. */
export const CHANGED = 'solwrk:changed';

/** Set by the dock: called when the workload that was shown is no longer on the menu. */
let showOther: (next: string | null, was: string | null) => void = () => undefined;
export const whenActiveGone = (fn: typeof showOther): void => { showOther = fn; };

export function applySnapshot(snapshot: Snapshot): void {
  const { activeWorkload: was, snapshot: before } = store.getState();
  if (was !== null && snapshot.workloads.some((w) => w.id === was)) {
    store.setState({ snapshot });
    return;
  }
  const usable = snapshot.workloads.filter((w) => !w.error);
  const next = (usable.find((w) => w.roles.some((r) => r.runtime !== 'missing')) ?? usable[0])?.id ?? null;
  if (before === null) store.setState({ snapshot, activeWorkload: next }); // page load: the dock restores what was open last
  else {
    store.setState({ snapshot });
    if (next !== was) showOther(next, was);
  }
}

export function connectEvents(): void {
  let delay = 500;
  const open = (): void => {
    if (!store.getState().signedIn) return; // resumed after signing in again (the page reloads)
    const ws = openSocket('/ws/events');
    ws.onopen = () => {
      delay = 500;
      // The end of an action may have been missed while the link was down: no mark stays from before.
      store.setState({ link: 'live', team: {} });
    };
    ws.onmessage = (msg) => {
      const event = JSON.parse(String(msg.data)) as ServerEvent;
      if (event.t === 'snapshot') applySnapshot(event.data);
      else if (event.t === 'team') setTeam(event.workload, event.end ? null : { verb: event.verb, done: event.done, total: event.total });
      else window.dispatchEvent(new CustomEvent(CHANGED, { detail: event }));
    };
    ws.onclose = () => {
      store.setState({ link: 'lost' });
      window.setTimeout(open, delay);
      delay = Math.min(delay * 2, 5000);
    };
  };
  open();
}

const VERB_TEXT: Record<LifecycleVerb, string> = { up: 'Start', down: 'Stop', restart: 'Restart' };

/** Ask before any lifecycle action, then send it to the runner through the gateway. */
export function askLifecycle(verb: LifecycleVerb, workload: string, roles: string[], what: string): void {
  const explain: Record<LifecycleVerb, string> = {
    up: 'This starts the terminal(s) in tmux. A Claude role begins with its boot turn.',
    down: 'This ends the tmux session(s). A Claude role loses its conversation context; files and the board stay.',
    restart: 'This kills the running program and starts it again in the same tmux session. A Claude role loses its conversation context.',
  };
  store.setState({
    menu: null,
    confirm: {
      title: `${VERB_TEXT[verb]} ${what}?`,
      text: explain[verb],
      action: VERB_TEXT[verb],
      danger: verb !== 'up',
      run: () => {
        api.post<LifecycleResult>('/api/lifecycle', { verb, workload, roles })
          .then((res) => toast(res.code === 0 ? `${VERB_TEXT[verb]}: done` : `wrk ${verb} failed:\n${res.output}`, res.code !== 0))
          .catch((err: Error) => toast(`${VERB_TEXT[verb]} failed: ${err.message}`, true));
      },
    },
  });
}

function setTeam(workload: string, run: TeamRun | null): void {
  const { [workload]: _was, ...rest } = store.getState().team;
  store.setState({ team: run ? { ...rest, [workload]: run } : rest });
}

/**
 * Ask, then start, restart or stop the whole team. The question names the workload and the
 * roles it takes. While it runs the workload is marked in the tree; the mark is taken off
 * when the answer arrives, whatever it is.
 */
export function askTeam(verb: LifecycleVerb, workload: WorkloadView): void {
  const ask = teamQuestion(verb, workload.id, workload.roles);
  store.setState({
    menu: null,
    confirm: {
      title: ask.title, text: ask.text, action: ask.action, danger: ask.danger,
      run: () => {
        setTeam(workload.id, { verb, done: 0, total: null });
        api.post<TeamResult>(`/api/workloads/${encodeURIComponent(workload.id)}/team`, { verb })
          .then((result) => {
            const sum = teamSummary(result);
            if (sum.bad) store.setState({ report: { title: sum.text, lines: sum.lines } });
            else toast(sum.text);
          })
          .catch((err: Error) => toast(`${ask.action} of ${workload.id} failed: ${err.message}`, true))
          .finally(() => setTeam(workload.id, null));
      },
    },
  });
}

/** Ask, then stop a front's role and take the front out of the workload file. `closePanel` closes its panel once it is gone. */
export function askRemoveFront(workload: WorkloadView, role: RoleView, closePanel: () => void): void {
  const base = baseOf(role);
  const running = role.runtime !== 'missing';
  store.setState({
    menu: null,
    confirm: {
      title: `Remove front ${role.front} from ${base}?`,
      text: (running ? `This first stops ${role.id} (its tmux session ends${role.kind === 'claude' ? ', and the agent loses its conversation context' : ''}), then takes` : `${role.id} is not running. This takes`)
        + ` "${role.front}" out of the fronts of ${base} in ${workload.file}, so the role ${role.id} is gone from ${workload.id}. `
        + 'Board tasks for the front, its files and its output log stay on disk. Agents that are running keep the list of fronts they were started with.',
      action: 'Remove front',
      danger: true,
      run: () => {
        api.post<FrontRemoved>(`/api/workloads/${encodeURIComponent(workload.id)}/fronts/remove`, { role: base, front: role.front })
          .then((done) => { closePanel(); applySnapshot(done.snapshot); toast(`Removed front ${role.front}: ${done.role} is stopped and no longer in the workload file.`); })
          .catch((err: Error) => toast(`Front not removed: ${err.message}`, true));
      },
    },
  });
}

/** Start a shell under "Other terminals", then hand it to `open` (the dock opens its panel). No question: nothing is lost by it. */
export function spinShell(open: (made: NewTerminal) => void): void {
  api.post<NewTerminal>('/api/terminals/new', {})
    .then((made) => { applySnapshot(made.snapshot); open(made); })
    .catch((err: Error) => toast(`No new shell: ${err.message}`, true));
}

/** Ask, then end a session listed under "Other terminals". `closePanel` closes its panel once it is gone. */
export function askRemoveOther(other: OtherTerminal, closePanel: () => void): void {
  store.setState({
    menu: null,
    confirm: {
      title: `Remove terminal ${other.session}?`,
      text: `This ends the tmux session "${other.session}" on socket "${other.socket}" and the program running in it (${other.command || 'nothing'}). It cannot be brought back. To keep it running and only hide its panel, use "Close panel" instead.`,
      action: 'Remove',
      danger: true,
      run: () => {
        api.post<Snapshot>('/api/terminals/remove', { terminalId: other.terminalId })
          .then((snapshot) => { closePanel(); applySnapshot(snapshot); toast(`Removed terminal ${other.session}.`); })
          .catch((err: Error) => toast(`Remove failed: ${err.message}`, true));
      },
    },
  });
}

/** Ask, then delete a role's output log. `done` runs once it is gone (the log panel reads again). */
export function askRemoveLog(workload: string, role: string, logging: boolean, done: () => void = () => undefined): void {
  store.setState({
    menu: null,
    confirm: {
      title: `Delete the output log of ${role}?`,
      text: logging
        ? `What ${role} printed so far is removed from the state folder and cannot be brought back. The role is still being logged: its log starts again, empty, from now.`
        : `What ${role} printed is removed from the state folder and cannot be brought back. Nothing is stopped or started.`,
      action: 'Delete log',
      danger: true,
      run: () => {
        api.post<{ freed: number }>(`/api/workloads/${encodeURIComponent(workload)}/log/${encodeURIComponent(role)}/remove`, {})
          .then(() => { toast(`Deleted the output log of ${role}.`); done(); })
          .catch((err: Error) => toast(`Log not deleted: ${err.message}`, true));
      },
    },
  });
}

/** Ask, then take a workload off the menu. Its file and its folders stay as they are. */
export function askRemoveWorkload(workload: WorkloadView): void {
  store.setState({
    menu: null,
    confirm: {
      title: `Remove ${workload.error ? 'this file' : workload.id} from the menu?`,
      text: `${workload.file} is only taken off the list of this host: the file, its board and its results stay on disk. Add it again with "Add workload", or by starting it with wrk up.`,
      action: 'Remove',
      danger: true,
      run: () => {
        api.post<Snapshot>('/api/workloads/remove', { file: workload.file })
          .then((snapshot) => { applySnapshot(snapshot); toast(`Removed ${workload.error ? workload.file : workload.id} from the menu`); })
          .catch((err: Error) => toast(`Not removed: ${err.message}`, true));
      },
    },
  });
}
