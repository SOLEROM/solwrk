// Cockpit state. The registry snapshot comes from the backend; everything else is view state.
import { create } from 'zustand';
import type { LifecycleResult, LifecycleVerb, NewTerminal, OtherTerminal, RoleView, ServerEvent, Snapshot, UiSettings, WorkloadView } from '../../shared/src/protocol.js';
import { api, openSocket } from './api.js';

export interface MenuItem { label: string; run?: () => void; danger?: boolean; disabled?: boolean; separator?: boolean }
export interface Confirm { title: string; text: string; action: string; danger: boolean; run: () => void }

interface State {
  snapshot: Snapshot | null;
  signedIn: boolean;
  link: 'connecting' | 'live' | 'lost';
  activeWorkload: string | null;
  openPanels: string[];
  focusedPanel: string | null;
  /** The assistant view (skills, config, help) covering the workspace, if any. */
  assist: string | null;
  /** The workload tree: `expandAll` lists every workload's rows, not only the shown one's; `folded` are the ones folded by hand. */
  tree: { expandAll: boolean; folded: string[] };
  /** The dialog that creates or adds a workload is open. */
  addingWorkload: boolean;
  menu: { x: number; y: number; items: MenuItem[] } | null;
  confirm: Confirm | null;
  toast: { text: string; bad: boolean } | null;
  /** Settings the browser needs, from the app settings files. */
  ui: UiSettings;
  set: (patch: Partial<State>) => void;
}

export const useStore = create<State>((set) => ({
  snapshot: null,
  signedIn: false,
  link: 'connecting',
  activeWorkload: null,
  openPanels: [],
  focusedPanel: null,
  assist: null,
  tree: { expandAll: false, folded: [] },
  addingWorkload: false,
  menu: null,
  confirm: null,
  toast: null,
  ui: { terminal_font_size: 13, terminal_scrollback: 2000 },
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

/** Fetch the settings the browser needs. On failure the built-in values stay. */
export function loadUi(): void {
  api.get<UiSettings>('/api/settings').then((ui) => store.setState({ ui }), () => undefined);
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
      store.setState({ link: 'live' });
    };
    ws.onmessage = (msg) => {
      const event = JSON.parse(String(msg.data)) as ServerEvent;
      if (event.t === 'snapshot') applySnapshot(event.data);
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
