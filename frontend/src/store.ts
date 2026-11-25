// Cockpit state. The registry snapshot comes from the backend; everything else is view state.
import { create } from 'zustand';
import type { LifecycleResult, LifecycleVerb, RoleView, ServerEvent, Snapshot, WorkloadView } from '../../shared/src/protocol.js';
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
  menu: { x: number; y: number; items: MenuItem[] } | null;
  confirm: Confirm | null;
  toast: { text: string; bad: boolean } | null;
  set: (patch: Partial<State>) => void;
}

export const useStore = create<State>((set) => ({
  snapshot: null,
  signedIn: false,
  link: 'connecting',
  activeWorkload: null,
  openPanels: [],
  focusedPanel: null,
  menu: null,
  confirm: null,
  toast: null,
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

/** File and board panels listen for this to reload. */
export const CHANGED = 'solwrk:changed';

function applySnapshot(snapshot: Snapshot): void {
  const state = store.getState();
  let active = state.activeWorkload;
  if (!active || !snapshot.workloads.some((w) => w.id === active)) {
    const usable = snapshot.workloads.filter((w) => !w.error);
    active = (usable.find((w) => w.roles.some((r) => r.runtime !== 'missing')) ?? usable[0])?.id ?? null;
  }
  store.setState({ snapshot, activeWorkload: active });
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
