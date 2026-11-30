// The Dockview workspace: panels are views. Opening, closing, moving or hiding one never
// starts or stops a terminal; closing a terminal panel only detaches from tmux.
import { createDockview, themeAbyss, type DockviewApi, type IContentRenderer, type SerializedDockview } from 'dockview';
import { createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { placeBack, readHidden, spotOf, type DockLayout, type HiddenPanel } from '../../shared/src/hidepanel.js';
import type { LayoutSaveKind } from '../../shared/src/layouthint.js';
import type { NamedLayoutInfo } from '../../shared/src/namedlayouts.js';
import type { PresetLayout, RoleView, WorkloadView } from '../../shared/src/protocol.js';
import { uptimeNote } from '../../shared/src/runstate.js';
import { api } from './api.js';
import { FlowPanel } from './Flow.js';
import { RolesPanel } from './Roles.js';
import { LogPanel } from './OutputLog.js';
import { BoardPanel, FilesPanel } from './panels.js';
import { WorkloadConfigPanel } from './WorkloadConfig.js';
import { roleByTerminal, store, toast, whenActiveGone } from './store.js';
import { acquire, release, whenHideAsked, whenLogAsked } from './terminals.js';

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
/** A change of the arrangement that no save has picked up yet. */
let unsaved = false;
/** Tell the bottom bar how a save ended, unless the dock moved on: another workspace, or a newer change. */
function saved(kind: LayoutSaveKind, mine: number, error?: string, name?: string): void {
  if (mine !== turn || unsaved) return;
  const what = { kind, at: Date.now(), ...(name === undefined ? {} : { name }) };
  store.setState({ layoutSave: error === undefined ? { state: 'saved', ...what } : { state: 'failed', ...what, error } });
}
/**
 * The panels hidden from this workspace, each with the place it had. Hiding is not closing:
 * the role stays marked in the tree and its panel comes back where it was. The list is
 * stored with the layout, so it lasts over a reload and a change of workload.
 */
let hidden: HiddenPanel[] = [];
function setHidden(next: HiddenPanel[]): void {
  hidden = next;
  const ids = next.map((h) => h.id);
  const was = store.getState().hiddenPanels;
  if (ids.length !== was.length || ids.some((id, i) => id !== was[i])) store.setState({ hiddenPanels: ids });
}
/** The arrangement as it is stored: Dockview's own layout, and the hidden panels with it. */
const arrangement = (): object => ({ ...dock!.toJSON(), hidden });
/** The arrangement changed: store it a moment after the last change. */
function changed(): void {
  unsaved = true;
  if (store.getState().layoutSave.state !== 'pending') store.setState({ layoutSave: { state: 'pending' } });
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => void saveWorkspace(), 800);
}
function saveWorkspace(): Promise<unknown> {
  window.clearTimeout(saveTimer);
  if (!dock || !loaded) return Promise.resolve();
  const mine = turn;
  unsaved = false;
  return api.put(`/api/layouts/${workspaceKey(shown)}`, arrangement())
    .then(() => saved('auto', mine), (err: Error) => saved('auto', mine, err.message));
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
      if (options.name === 'roles') return reactRenderer((p) => createElement(RolesPanel, { workload: p.workload }));
      if (options.name === 'files') return reactRenderer((p) => createElement(FilesPanel, { workload: p.workload, root: p.root }));
      if (options.name === 'log') return reactRenderer((p) => createElement(LogPanel, { workload: p.workload, role: p.role }));
      if (options.name === 'wlcfg') return reactRenderer((p) => createElement(WorkloadConfigPanel, { workload: p.workload }));
      if (options.name === 'assist') return reactRenderer(() => createElement('div'));
      return terminalRenderer(options.id);
    },
  });
  // A role's tab tells in its tooltip how long the role has been up, worked out when the mouse comes to it.
  container.addEventListener('mouseover', (event) => {
    const panel = dock?.panels.find((p) => p.view.tab.element.contains(event.target as Node));
    const info = panel && roleByTerminal(panel.id);
    if (panel && info) panel.view.tab.element.title = [info.role.id, uptimeNote(info.role, Date.now())].filter(Boolean).join('\n');
  });
  const track = (): void => store.setState({ openPanels: dock!.panels.map((p) => p.id) });
  // A role with a background color of its own shows it as a dot on its tab.
  const updateTabDots = (): void => {
    if (!dock) return;
    for (const panel of dock.panels) {
      const bg = roleByTerminal(panel.id)?.role.bgcolor ?? null;
      const tab = panel.view.tab.element;
      let dot = tab.querySelector<HTMLSpanElement>('.bgcolor-dot');
      if (bg) {
        if (!dot) { dot = document.createElement('span'); dot.className = 'bgcolor-dot'; tab.prepend(dot); }
        dot.style.background = bg;
      } else {
        dot?.remove();
      }
    }
  };
  store.subscribe(updateTabDots);
  dock.onDidAddPanel((panel) => {
    track();
    updateTabDots();
    // However it came back (a click, a preset), an open panel is not a hidden one.
    if (!restoring && hidden.some((h) => h.id === panel.id)) setHidden(hidden.filter((h) => h.id !== panel.id));
  });
  whenHideAsked(hidePanel);
  whenLogAsked((workload, role, beside) => openLog(workload, role, { ref: beside, direction: 'within' }));
  dock.onDidRemovePanel(track);
  dock.onDidActivePanelChange((event) => store.setState({ focusedPanel: event.panel?.id ?? null }));
  dock.onDidLayoutChange(() => {
    if (restoring || !loaded) return;
    changed();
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
    setHidden(readHidden(layout).filter((h) => !dock!.getPanel(h.id))); // a saved layout brings its own hidden panels
    return true;
  } catch {
    dock.clear();
    setHidden([]);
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
  unsaved = false;
  setHidden([]); // the other workspace's; this one's come with its layout
  store.setState({ layoutSave: { state: 'none' } }); // nothing of this workspace was saved yet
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
  // A workspace whose panels are all hidden is still an arrangement: it is not replaced by a preset.
  if ((hasPanels(saved) || (saved !== null && readHidden(saved).length > 0)) && load(saved)) return;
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
  const was = hidden.find((h) => h.id === id);
  if (was) {
    setHidden(hidden.filter((h) => h.id !== id));
    if (showAgain(was, component, title, params)) return;
  }
  const reference = place && dock.getPanel(place.ref) ? place : null;
  dock.addPanel({
    id, component, title, params,
    ...(reference ? { position: { referencePanel: reference.ref, direction: reference.direction } } : {}),
  });
}

/**
 * Hide a panel: it leaves the layout as with close (a terminal only detaches), but its place
 * is remembered and the tree marks it, so that showing it puts it back there.
 */
export function hidePanel(id: string): void {
  const panel = dock?.getPanel(id);
  if (!dock || !panel) return;
  if (dock.hasMaximizedGroup()) dock.exitMaximizedGroup(); // the place is the one in the normal arrangement
  const layout = dock.toJSON() as unknown as DockLayout;
  const spot = spotOf(layout, id);
  panel.api.close();
  if (spot) setHidden([...hidden.filter((h) => h.id !== id), { id, panel: layout.panels[id], spot }]);
  if (loaded) changed();
}

/** Show a hidden panel where it was. False when its old place cannot be found: the caller opens it as a new panel. */
function showAgain(was: HiddenPanel, component: string, title: string, params: Params): boolean {
  if (!dock) return false;
  const now = dock.toJSON();
  const place = placeBack(now as unknown as DockLayout, was);
  if (place.kind === 'default') return false;
  if (place.kind === 'tab') {
    if (!dock.getGroup(place.group)) return false;
    dock.addPanel({ id: was.id, component, title, params, position: { referenceGroup: place.group, index: place.index } });
    return true;
  }
  // Its own cell is back only by building the arrangement again; terminals stay attached over it.
  restoring = true;
  let done = true;
  try {
    dock.fromJSON(place.layout as unknown as SerializedDockview);
    dock.getPanel(was.id)?.api.setActive();
  } catch {
    done = false;
    try { dock.fromJSON(now); } catch { dock.clear(); }
  } finally {
    restoring = false;
    store.setState({ openPanels: dock.panels.map((p) => p.id) });
  }
  if (done && loaded) changed();
  return done && dock.getPanel(was.id) !== undefined;
}

const boardId = (workload: string): string => `board:${workload}`;
const filesId = (workload: string, root: string): string => `files:${workload}/${root}`;

export const openTerminal = (id: string, title: string, place: Place = null): void => add(id, 'terminal', title, {}, place);
export const openBoard = (workload: string, place: Place = null): void => {
  const view = store.getState().snapshot?.workloads.find((w) => w.id === workload);
  const shared = view && view.siblings.length > 0;
  add(boardId(workload), 'board', shared ? `board · ${view.base} (shared)` : `board · ${workload}`, { workload }, place);
};
export const openFlow = (workload: string, place: Place = null): void =>
  add(`flow:${workload}`, 'flow', `flow · ${workload}`, { workload }, place);
/** The roles of a workload as they are defined. */
export const openRoles = (workload: string, place: Place = null): void =>
  add(`roles:${workload}`, 'roles', `roles · ${workload}`, { workload }, place);
/** The workload's own config file, as a form or as YAML. */
export const openWorkloadConfig = (workload: string, place: Place = null): void =>
  add(`wlcfg:${workload}`, 'wlcfg', `config · ${workload}`, { workload }, place);
/** A role's output log, read-only. From the role's own panel it opens as a tab beside it. */
export const openLog = (workload: string, role: string, place: Place = null): void =>
  add(`log:${workload}/${role}`, 'log', `log · ${role}`, { workload, role }, place);
/** A state folder's panel. Opened without a place, it becomes a tab beside the workload's other folder panels. */
export function openFiles(workload: string, root: string, place: Place = null): void {
  const sibling = place ? undefined : dock?.panels.find((p) => p.id.startsWith(`files:${workload}/`) && p.id !== filesId(workload, root));
  add(filesId(workload, root), 'files', `${root} · ${workload}`, { workload, root }, sibling ? { ref: sibling.id, direction: 'within' } : place);
}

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

/** Close every panel in the workspace, giving the user a blank slate to open panels on demand. */
export function clearAll(): void {
  if (!dock || !loaded) return;
  setHidden([]);
  dock.clear();
}

/** The panels in reading order: the groups left to right and top to bottom, the tabs of each in their order. */
function panelsInOrder(): string[] {
  if (!dock) return [];
  const at = (el: HTMLElement): { top: number; left: number } => el.getBoundingClientRect();
  return [...dock.groups]
    .sort((a, b) => Math.round(at(a.element).left - at(b.element).left) || Math.round(at(a.element).top - at(b.element).top))
    .flatMap((group) => group.panels.map((p) => p.id));
}

/** Put the keyboard focus into a panel that is open: a terminal gets its cursor. */
export function focusPanel(id: string): void {
  const panel = dock?.getPanel(id);
  if (!panel) return;
  panel.api.setActive();
  if (panel.api.component === 'terminal') {
    acquire(id).focus();
    return;
  }
  // A board or a files panel has no cursor of its own: the focus goes to the panel, so that keys no longer reach the terminal it came from.
  const content = panel.view.content.element;
  content.tabIndex = -1;
  content.focus({ preventScroll: true });
}

/** Move the focus to the next panel (`by` 1) or the one before (-1), around the end. False when no panel is open. */
export function cyclePanel(by: 1 | -1): boolean {
  const ids = panelsInOrder();
  if (!dock || ids.length === 0) return false;
  const now = ids.indexOf(dock.activePanel?.id ?? '');
  focusPanel(ids[now === -1 ? (by === 1 ? 0 : ids.length - 1) : (now + by + ids.length) % ids.length]);
  return true;
}

/** The id of the panel that has the focus in the dock, if one is open. */
export const activePanelId = (): string | null => dock?.activePanel?.id ?? null;

/** Put every hidden panel of this workspace back where it was. Returns how many there were. */
export function showAllHidden(): number {
  const all = [...hidden];
  for (const was of all) {
    const role = roleByTerminal(was.id);
    const title = role?.role.id ?? (was.panel as { title?: string } | undefined)?.title ?? was.id;
    const view = was.panel as { contentComponent?: string; params?: Params } | undefined;
    add(was.id, view?.contentComponent ?? 'terminal', title, view?.params ?? {}, null);
  }
  return all.length;
}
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
  setHidden([]); // a preset is a new arrangement: the places of hidden panels are gone with the old one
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

const DEFAULT_PRESETS: { name: string; layout: PresetLayout }[] = [
  { name: 'Manager focus', layout: 'mgr-wide' }, { name: 'Worker grid', layout: 'grid' },
  { name: 'All', layout: 'all' }, { name: 'Knowledge', layout: 'knowledge' },
];
/** The built-in layouts on the bottom bar: the workload file's own `presets`, else the four standard ones. */
export const presetsOf = (workload: WorkloadView | undefined): { name: string; layout: PresetLayout }[] =>
  (workload && workload.presets.length > 0 ? workload.presets : DEFAULT_PRESETS);

const namedUrl = (workload: string): string => `/api/named-layouts/${encodeURIComponent(workload)}`;

/**
 * Store the arrangement as it is now, hidden panels and all, under a name of the user's.
 * A name that exists is refused by the backend unless `overwrite` is set. Rejects with the reason.
 */
export async function saveNamed(workload: string, name: string, overwrite: boolean): Promise<void> {
  if (!dock || !loaded || shown !== workload) throw new Error(`The panels of ${workload} are not the ones shown.`);
  const mine = turn;
  try {
    const items = await api.put<NamedLayoutInfo[]>(namedUrl(workload), { name, layout: arrangement(), overwrite });
    store.setState({ namedLayouts: { workload, items, error: null } });
    saved('named', mine, undefined, name);
  } catch (err) {
    saved('named', mine, (err as Error).message, name);
    throw err;
  }
}

/**
 * Bring a named layout back: its panels, and its hidden panels as hidden. If it cannot be
 * restored, the arrangement from before stays. Rejects with the reason.
 */
export async function applyNamed(workload: string, name: string): Promise<void> {
  const mine = turn;
  const layout = await api.get<SerializedDockview>(`${namedUrl(workload)}/layout?name=${encodeURIComponent(name)}`);
  if (!dock || !loaded || mine !== turn || shown !== workload) return; // another workload was chosen meanwhile
  if (dock.hasMaximizedGroup()) dock.exitMaximizedGroup();
  const before = arrangement() as SerializedDockview;
  if (!load(layout)) {
    load(before);
    throw new Error(`The layout "${name}" could not be restored. The panels stay as they were.`);
  }
  void saveWorkspace(); // the workspace is now this arrangement
}
