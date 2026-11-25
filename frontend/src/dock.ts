// The Dockview workspace: panels are views. Opening, closing, moving or hiding one never
// starts or stops a terminal; closing a terminal panel only detaches from tmux.
import { createDockview, themeAbyss, type DockviewApi, type IContentRenderer, type SerializedDockview } from 'dockview';
import { createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { PresetLayout, RoleView, WorkloadView } from '../../shared/src/protocol.js';
import { api } from './api.js';
import { BoardPanel, FilesPanel } from './panels.js';
import { store, toast } from './store.js';
import { acquire, release } from './terminals.js';

let dock: DockviewApi | null = null;
let restoring = false;
let saveTimer = 0;
const AUTO = 'auto.last';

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
      if (options.name === 'files') return reactRenderer((p) => createElement(FilesPanel, { workload: p.workload, root: p.root }));
      return terminalRenderer(options.id);
    },
  });
  const track = (): void => store.setState({ openPanels: dock!.panels.map((p) => p.id) });
  dock.onDidAddPanel(track);
  dock.onDidRemovePanel(track);
  dock.onDidActivePanelChange((event) => store.setState({ focusedPanel: event.panel?.id ?? null }));
  dock.onDidLayoutChange(() => {
    if (restoring) return;
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => void api.put(`/api/layouts/${AUTO}`, dock!.toJSON()).catch(() => undefined), 800);
  });
}

function load(layout: SerializedDockview): boolean {
  if (!dock) return false;
  restoring = true;
  try {
    dock.fromJSON(layout);
    return true;
  } catch {
    dock.clear();
    return false;
  } finally {
    restoring = false;
    store.setState({ openPanels: dock.panels.map((p) => p.id) });
  }
}

/** On page load: the last layout, or the first preset of the active workload. */
export async function restoreInitial(): Promise<void> {
  const saved = await api.get<SerializedDockview | null>(`/api/layouts/${AUTO}`).catch(() => null);
  if (saved && Object.keys((saved as { panels?: object }).panels ?? {}).length > 0 && load(saved)) return;
  const workload = store.getState().snapshot?.workloads.find((w) => w.id === store.getState().activeWorkload);
  if (workload && workload.roles.some((r) => r.runtime !== 'missing')) applyPreset(workload, 'mgr-wide');
}

type Place = { ref: string; direction: 'right' | 'below' | 'within' } | null;

function add(id: string, component: string, title: string, params: Params, place: Place): void {
  if (!dock) return;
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
export const openFiles = (workload: string, root: string, place: Place = null): void =>
  add(filesId(workload, root), 'files', `${root} · ${workload}`, { workload, root }, place);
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
    void api.put(`/api/layouts/${AUTO}`, dock.toJSON()).catch(() => undefined);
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
