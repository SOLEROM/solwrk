// The Dockview workspace: panels are views. Opening, closing, moving or hiding one never
// starts or stops a terminal; closing a terminal panel only detaches from tmux.
import { createDockview, themeAbyss, type DockviewApi, type IContentRenderer, type SerializedDockview } from 'dockview';
import { createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { PresetLayout, RoleView, WorkloadView } from '../../shared/src/protocol.js';
import { api } from './api.js';
import { FlowPanel } from './Flow.js';
import { BoardPanel, FilesPanel } from './panels.js';
import { store, toast, whenActiveGone } from './store.js';
import { acquire, release } from './terminals.js';

let dock: DockviewApi | null = null;
let restoring = false;
let saveTimer = 0;
const AUTO = 'auto.last';
// Each workload has its own workspace: the panels that were open while it was the one
// shown. The dock holds one workspace at a time; moving to another workload saves this
// one and loads the other.
/** The workload whose workspace the dock holds. */
let shown: string | null = null;
/** False while a workspace is being fetched: what the dock holds then is not `shown`'s. */
let loaded = false;
let turn = 0;
const workspaceKey = (workload: string | null): string => (workload ? `ws.${workload}` : AUTO);
function saveWorkspace(): Promise<unknown> {
  window.clearTimeout(saveTimer);
  if (!dock || !loaded) return Promise.resolve();
  return api.put(`/api/layouts/${workspaceKey(shown)}`, dock.toJSON()).catch(() => undefined);
}

type Params = Record<string, string>;

function terminalRenderer(id: string): IContentRenderer {
  const element = document.createElement('div');
  element.className = 'panel-fill';
  return {
    element,
    init() {
      element.append(acquire(id).element);
    },
    focus() {
      acquire(id).focus();
    },
    dispose() {
      release(id);
    },
  };
}

function reactRenderer(render: (params: Params) => React.ReactElement): IContentRenderer {
  const element = document.createElement('div');
  element.className = 'panel-fill';
  let root: Root | null = null;
  return {
    element,
    init(parameters) {
      root = createRoot(element);
      root.render(render(parameters.params as Params));
    },
    dispose() {
      root?.unmount();
    },
  };
}

export function mountDock(container: HTMLElement): void {
  dock = createDockview(container, {
    theme: themeAbyss,
    disableFloatingGroups: true,
    createComponent: (options) => {
      if (options.name === 'board') return reactRenderer((p) => createElement(BoardPanel, { workload: p.workload }));
      if (options.name === 'flow') return reactRenderer((p) => createElement(FlowPanel, { workload: p.workload }));
      if (options.name === 'files') return reactRenderer((p) => createElement(FilesPanel, { workload: p.workload, root: p.root }));
      if (options.name === 'assist') return reactRenderer(() => createElement('div'));
      return terminalRenderer(options.id);
    },
  });
  const track = (): void => store.setState({ openPanels: dock!.panels.map((p) => p.id) });
  dock.onDidAddPanel(track);
  dock.onDidRemovePanel(track);
  dock.onDidActivePanelChange((event) => store.setState({ focusedPanel: event.panel?.id ?? null }));
  dock.onDidLayoutChange(() => {
    if (restoring || !loaded) return;
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => void saveWorkspace(), 800);
  });
  whenActiveGone((next, was) => {
    if (was !== null) void switchWorkload(next);
    else { // the first workload on the menu takes over the panels that are open
      shown = next;
      store.setState({ activeWorkload: next });
      void saveWorkspace();
    }
  });
}

function load(layout: SerializedDockview): boolean {
  if (!dock) return false;
  restoring = true;
  try {
    dock.fromJSON(layout);
    dropAssistPanels();
    return true;
  } catch {
    dock.clear();
    return false;
  } finally {
    restoring = false;
    store.setState({ openPanels: dock.panels.map((p) => p.id) });
  }
}

const hasPanels = (layout: SerializedDockview | null): layout is SerializedDockview =>
  layout !== null && Object.keys((layout as { panels?: object }).panels ?? {}).length > 0;

/** Fill the dock with the workspace of one workload: what was saved, else its first preset, else nothing. */
async function showWorkspace(id: string | null, orLast = false): Promise<void> {
  if (!dock) return;
  const mine = ++turn;
  shown = id;
  loaded = false;
  const empty = (): void => {
    restoring = true;
    try {
      dock!.clear();
    } finally {
      restoring = false;
      store.setState({ openPanels: [] });
    }
  };
  let saved: SerializedDockview | null = null;
  try {
    if (id) saved = await api.get<SerializedDockview | null>(`/api/layouts/${workspaceKey(id)}`);
    // Before workloads had a workspace each, there was one layout for all of them.
    if (!hasPanels(saved) && orLast && id) saved = await api.get<SerializedDockview | null>(`/api/layouts/${AUTO}`);
  } catch (err) {
    if (mine !== turn) return;
    // Not known what was saved: show nothing and save nothing, so the stored workspace stays as it is.
    empty();
    toast(`The panels of ${id} could not be loaded (${(err as Error).message}). Choose the workload again to retry.`, true);
    shown = null;
    return;
  }
  if (mine !== turn) return; // another workload was chosen meanwhile
  loaded = true;
  if (hasPanels(saved) && load(saved)) return;
  restoring = true;
  try {
    dock.clear();
  } finally {
    restoring = false;
    store.setState({ openPanels: [] });
  }
  const workload = store.getState().snapshot?.workloads.find((w) => w.id === id);
  if (workload && workload.roles.some((r) => r.runtime !== 'missing')) applyPreset(workload, 'mgr-wide');
}

/** On page load: the workload that was open last, with its workspace. */
export async function restoreInitial(): Promise<void> {
  const menu = await api.get<{ open: string | null }>('/api/menu').catch(() => null);
  const state = store.getState();
  const open = state.snapshot?.workloads.find((w) => w.id === menu?.open && !w.error)?.id ?? state.activeWorkload;
  store.setState({ activeWorkload: open });
  const first = menu !== null && menu.open === null; // the one layout from before is taken over once
  if (first && open) void api.put('/api/menu', { open }).catch(() => undefined);
  await showWorkspace(open, first);
}

/**
 * Move to another workload: save the panels of the one shown, then show the other's.
 * No terminal starts or stops; the panels that close only detach.
 */
export async function switchWorkload(id: string | null): Promise<void> {
  if (!dock) return;
  if (id === shown) {
    if (store.getState().activeWorkload !== id) store.setState({ activeWorkload: id });
    return;
  }
  const was = shown;
  const saving = store.getState().snapshot?.workloads.some((w) => w.id === was) || was === null ? saveWorkspace() : Promise.resolve();
  loaded = false; // nothing more is saved under the old name
  window.clearTimeout(saveTimer);
  store.setState({ activeWorkload: id, assist: null });
  if (id) void api.put('/api/menu', { open: id }).catch(() => undefined);
  await saving; // so that coming straight back reads what was just saved
  await showWorkspace(id);
}

type Place = { ref: string; direction: 'right' | 'below' | 'within' } | null;

function add(id: string, component: string, title: string, params: Params, place: Place): void {
  if (!dock) return;
  if (!restoring) store.setState({ assist: null }); // opening a panel from the tree shows the workloads view
  const existing = dock.getPanel(id);
  if (existing) {
    existing.api.setActive();
    return;
  }
  const reference = place && dock.getPanel(place.ref) ? place : null;
  dock.addPanel({
    id, component, title, params,
    ...(reference ? { position: { referencePanel: reference.ref, direction: reference.direction } } : {}),
  });
}

const boardId = (workload: string): string => `board:${workload}`;
const filesId = (workload: string, root: string): string => `files:${workload}/${root}`;

export const openTerminal = (id: string, title: string, place: Place = null): void => add(id, 'terminal', title, {}, place);
export const openBoard = (workload: string, place: Place = null): void =>
  add(boardId(workload), 'board', `board · ${workload}`, { workload }, place);
export const openFlow = (workload: string, place: Place = null): void =>
  add(`flow:${workload}`, 'flow', `flow · ${workload}`, { workload }, place);
export const openFiles = (workload: string, root: string, place: Place = null): void =>
  add(filesId(workload, root), 'files', `${root} · ${workload}`, { workload, root }, place);

/**
 * The assistant views (Skills, Config, Help). They are not dock panels: one at a time covers
 * the whole workspace, on top of the terminals, which stay attached underneath.
 */
export const ASSIST_VIEWS = [
  { id: 'skills', label: 'Skills' }, { id: 'config', label: 'Config' }, { id: 'help', label: 'Help' },
] as const;
export type AssistView = (typeof ASSIST_VIEWS)[number]['id'];
export const assistLabel = (view: string): string => ASSIST_VIEWS.find((v) => v.id === view)?.label ?? view;
/** Select what fills the workspace: an assistant view, or null for the workloads (terminal) view. */
export function selectView(view: AssistView | null): void {
  if (view && document.activeElement instanceof HTMLElement) document.activeElement.blur(); // keys must not reach a covered terminal
  store.setState({ assist: view });
}
/** Layouts saved while these views were dock panels may still hold one: drop it. */
function dropAssistPanels(): void {
  dock?.panels.filter((p) => p.id.startsWith('assist:')).forEach((p) => p.api.close());
}
export const closePanel = (id: string): void => dock?.getPanel(id)?.api.close();
export function toggleMaximize(id: string): void {
  const panel = dock?.getPanel(id);
  if (!dock || !panel) return;
  if (dock.hasMaximizedGroup()) dock.exitMaximizedGroup();
  else dock.maximizeGroup(panel);
}

/** Lay items out as a grid to the right of `anchor` (or filling the dock when there is none). */
function grid(items: { id: string; title: string }[], anchor: string | null): void {
  const cols = Math.max(1, Math.ceil(Math.sqrt(items.length)));
  items.forEach((item, i) => {
    const row = Math.floor(i / cols);
    const col = i % cols;
    const place: Place =
      row > 0 ? { ref: items[i - cols].id, direction: 'below' }
      : col > 0 ? { ref: items[i - 1].id, direction: 'right' }
      : anchor ? { ref: anchor, direction: 'right' } : null;
    openTerminal(item.id, item.title, place);
  });
}

const tab = (role: RoleView): { id: string; title: string } => ({ id: role.terminalId, title: role.id });

/** Built-in presets, generated from the workload. Roles marked `pin: true` keep the left column. */
export function applyPreset(workload: WorkloadView, layout: PresetLayout): void {
  if (!dock) return;
  restoring = true;
  try {
    dock.clear();
    const live = workload.roles.filter((r) => r.runtime !== 'missing');
    const pinned = workload.roles.filter((r) => r.pin);
    const lead = pinned[0] ?? workload.roles[0];
    if (!lead) return;
    if (layout === 'all') {
      grid((live.length ? live : workload.roles).map(tab), null);
    } else if (layout === 'grid') {
      const fronts = workload.roles.filter((r) => r.front !== null);
      pinned.forEach((r, i) => openTerminal(r.terminalId, r.id, i ? { ref: pinned[i - 1].terminalId, direction: 'below' } : null));
      grid((fronts.length ? fronts : live.filter((r) => !r.pin)).map(tab), pinned[0]?.terminalId ?? null);
    } else if (layout === 'knowledge') {
      openTerminal(lead.terminalId, lead.id);
      let ref = lead.terminalId;
      if (workload.board) {
        openBoard(workload.id, { ref, direction: 'right' });
        ref = boardId(workload.id);
      }
      const roots = [...workload.state].sort((a, b) => Number(b.key === 'findings') - Number(a.key === 'findings'));
      roots.forEach((s, i) => {
        openFiles(workload.id, s.key, i === 0 ? { ref, direction: ref === lead.terminalId ? 'right' : 'below' } : { ref: filesId(workload.id, roots[0].key), direction: 'within' });
      });
      if (roots[0]) dock.getPanel(filesId(workload.id, roots[0].key))?.api.setActive();
    } else {
      // mgr-wide: the lead large on the left, up to three others stacked on the right, the rest as tabs
      const others = live.filter((r) => r.id !== lead.id && r.kind === 'claude');
      const shells = live.filter((r) => r.id !== lead.id && r.kind === 'shell');
      openTerminal(lead.terminalId, lead.id);
      [...others, ...shells].forEach((r, i, all) => {
        const place: Place = i === 0 ? { ref: lead.terminalId, direction: 'right' }
          : i < 3 ? { ref: all[i - 1].terminalId, direction: 'below' } : { ref: all[2].terminalId, direction: 'within' };
        openTerminal(r.terminalId, r.id, place);
      });
      if (others.length + shells.length > 0) {
        try {
          dock.getPanel(lead.terminalId)?.group.api.setSize({ width: Math.round(dock.width * 0.56) });
        } catch {
          /* sizes are a nicety */
        }
      }
    }
    dock.getPanel(lead.terminalId)?.api.setActive();
  } finally {
    restoring = false;
    store.setState({ openPanels: dock.panels.map((p) => p.id) });
    void saveWorkspace();
  }
}

export function saveLayout(workload: string): void {
  if (!dock) return;
  api.put(`/api/layouts/user.${workload}`, dock.toJSON())
    .then(() => toast(`Layout saved for ${workload}`))
    .catch((err: Error) => toast(`Could not save the layout: ${err.message}`, true));
}

export function loadLayout(workload: string): void {
  api.get<SerializedDockview | null>(`/api/layouts/user.${workload}`)
    .then((saved) => {
      if (!saved) toast(`No saved layout for ${workload} yet`);
      else if (!load(saved)) toast('The saved layout could not be restored', true);
    })
    .catch((err: Error) => toast(err.message, true));
}
