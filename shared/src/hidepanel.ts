// Hiding a panel and showing it again in the place it had. Pure, and free of Node code: the
// frontend imports it. It works on the layout as Dockview serializes it: a tree of branches
// and groups ("leaf") whose orientation alternates with the depth, starting at the root's.
// A node's `size` is its extent along its parent's orientation; the root's is the dock's
// extent across the root's orientation.

export type Orientation = 'HORIZONTAL' | 'VERTICAL';
export interface GridLeaf { type: 'leaf'; data: { views: string[]; activeView?: string; id: string; [key: string]: unknown }; size?: number; visible?: boolean }
export interface GridBranch { type: 'branch'; data: GridNode[]; size?: number; visible?: boolean }
export type GridNode = GridLeaf | GridBranch;
export interface DockLayout {
  grid: { root: GridNode; width: number; height: number; orientation: Orientation };
  panels: Record<string, unknown>;
  activeGroup?: string;
  [key: string]: unknown;
}

/** Where a panel sat when it was hidden. */
export interface Spot {
  /** The id of its group. */
  group: string;
  /** The tabs of its group in order, itself among them. */
  tabs: string[];
  /** The orientation in which its group sat beside its neighbours. */
  axis: Orientation;
  /** The neighbours before its group (left or above) and after it, nearest first: the panels of each. */
  before: string[][];
  after: string[][];
  /** The part of the room its group had among its neighbours, 0 to 1. */
  share: number;
}

/** A hidden panel: what Dockview stored for it, and where it was. */
export interface HiddenPanel { id: string; panel: unknown; spot: Spot }

/** How to show a hidden panel again. `default` is the place of any new panel. */
export type Placement =
  | { kind: 'tab'; group: string; index: number }
  | { kind: 'layout'; layout: DockLayout }
  | { kind: 'default' };

const other = (o: Orientation): Orientation => (o === 'HORIZONTAL' ? 'VERTICAL' : 'HORIZONTAL');
const panelsOf = (node: GridNode): string[] => (node.type === 'leaf' ? node.data.views : node.data.flatMap(panelsOf));
const leaves = (node: GridNode): GridLeaf[] => (node.type === 'leaf' ? [node] : node.data.flatMap(leaves));
const sum = (nodes: GridNode[]): number => nodes.reduce((total, n) => total + (n.size ?? 0), 0);
const isLayout = (value: unknown): value is DockLayout => {
  const grid = (value as DockLayout | null)?.grid;
  return typeof grid === 'object' && grid !== null && typeof grid.root === 'object' && grid.root !== null
    && typeof (value as DockLayout).panels === 'object' && (value as DockLayout).panels !== null;
};

/** The place of an open panel, or null when the layout does not hold it. */
export function spotOf(layout: DockLayout, id: string): Spot | null {
  if (!isLayout(layout)) return null;
  const visit = (node: GridNode, axis: Orientation): Spot | null => {
    if (node.type === 'leaf') return null;
    for (const [i, child] of node.data.entries()) {
      if (child.type === 'branch') {
        const found = visit(child, other(axis));
        if (found) return found;
      } else if (child.data.views.includes(id)) {
        const room = sum(node.data);
        return {
          group: child.data.id, tabs: [...child.data.views], axis,
          before: node.data.slice(0, i).reverse().map(panelsOf),
          after: node.data.slice(i + 1).map(panelsOf),
          share: room > 0 ? (child.size ?? 0) / room : 0.5,
        };
      }
    }
    return null;
  };
  return visit(layout.grid.root, layout.grid.orientation);
}

/** Among the tabs it had: after the nearest one before it that is still there, else in front of the nearest one after it. */
function tabPlace(layout: DockLayout, { id, spot }: HiddenPanel): Placement | null {
  const at = spot.tabs.indexOf(id);
  const mates = spot.tabs.filter((tab) => tab !== id);
  const groups = leaves(layout.grid.root).filter((leaf) => leaf.data.views.some((view) => mates.includes(view)));
  // The old group id alone proves nothing: Dockview gives the id of a group that is gone to a new one.
  const group = groups.find((leaf) => leaf.data.id === spot.group) ?? groups[0];
  if (!group) return null;
  const views = group.data.views;
  const earlier = spot.tabs.slice(0, Math.max(at, 0)).reverse().find((tab) => views.includes(tab));
  const later = spot.tabs.slice(at + 1).find((tab) => views.includes(tab));
  const index = earlier !== undefined ? views.indexOf(earlier) + 1 : later !== undefined ? views.indexOf(later) : views.length;
  return { kind: 'tab', group: group.data.id, index };
}

/** Put `leaf` into `branch` at `index`, in a room of `extent`: it takes its old share, the others shrink in proportion. */
function insert(branch: GridBranch, index: number, leaf: GridLeaf, extent: number, share: number): void {
  const own = Math.round(extent * Math.min(Math.max(share, 0.1), 0.9));
  const had = sum(branch.data);
  const rest = extent - own;
  let left = rest;
  branch.data.forEach((child, i) => {
    const size = i === branch.data.length - 1 ? left : Math.round(had > 0 ? ((child.size ?? 0) * rest) / had : rest / branch.data.length);
    child.size = size;
    left -= size;
  });
  leaf.size = own;
  branch.data.splice(index, 0, leaf);
}

/**
 * Beside what is left of an old neighbour, in the orientation it had. `start`: before the
 * neighbour (it was the one after), `end`: after it. Changes `layout`, which is a copy.
 */
function besidePlace(layout: DockLayout, leaf: GridLeaf, spot: Spot, anchor: string[], side: 'start' | 'end'): boolean {
  const grid = layout.grid;
  if (grid.root.type !== 'branch') return false;
  const known = new Set(panelsOf(grid.root));
  const wanted = anchor.filter((id) => known.has(id));
  if (wanted.length === 0) return false;
  const holds = (node: GridNode): number => panelsOf(node).filter((id) => wanted.includes(id)).length;
  // A root with one group has no orientation to speak of: it takes the one that is needed.
  if (grid.root.data.length === 1 && grid.root.data[0].type === 'leaf') grid.orientation = spot.axis;
  const along = (o: Orientation): number => (o === 'HORIZONTAL' ? grid.width : grid.height);

  // Go down to the smallest node that holds all that is left of the neighbour.
  let parent: GridBranch | null = null;
  let node: GridNode = grid.root;
  let axis = grid.orientation; // the orientation of `node`, were it a branch
  for (;;) {
    if (node.type === 'leaf') break;
    const next: GridNode | undefined = node.data.find((child) => holds(child) === wanted.length);
    if (!next) break;
    parent = node;
    node = next;
    axis = other(axis);
  }
  /** The extent of `branch` along its own orientation `o`. */
  const room = (branch: GridBranch, o: Orientation): number => (branch === grid.root ? along(o) : sum(branch.data));
  /** The extent of a node across the orientation `o` of the branch `of` it sits in. */
  const across = (of: GridBranch, o: Orientation): number => (of === grid.root ? along(other(o)) : of.size ?? 0);

  if (node.type === 'leaf') {
    if (!parent) return false;
    const at = parent.data.indexOf(node);
    const parentAxis = other(axis);
    if (parentAxis === spot.axis) insert(parent, side === 'start' ? at : at + 1, leaf, room(parent, parentAxis), spot.share);
    else { // split the neighbour's cell
      const wrap: GridBranch = { type: 'branch', data: [node], size: node.size };
      parent.data[at] = wrap;
      insert(wrap, side === 'start' ? 0 : 1, leaf, across(parent, parentAxis), spot.share);
    }
    return true;
  }
  const first = node.data.findIndex((child) => holds(child) > 0);
  const last = node.data.length - 1 - [...node.data].reverse().findIndex((child) => holds(child) > 0);
  if (axis === spot.axis) {
    insert(node, side === 'start' ? first : last + 1, leaf, room(node, axis), spot.share);
    return true;
  }
  const whole = first === 0 && last === node.data.length - 1;
  if (whole && parent) {
    const at = parent.data.indexOf(node);
    insert(parent, side === 'start' ? at : at + 1, leaf, room(parent, other(axis)), spot.share);
    return true;
  }
  if (whole) { // the neighbour is the whole dock: a new root in the other orientation
    const extent = along(spot.axis);
    const root: GridBranch = { type: 'branch', data: [node], size: along(axis) };
    insert(root, side === 'start' ? 0 : 1, leaf, extent, spot.share);
    grid.root = root;
    grid.orientation = spot.axis;
    return true;
  }
  // The neighbour's parts lie in a longer row or column: fold them back into one cell and split that.
  const run = node.data.slice(first, last + 1);
  const extent = node === grid.root ? along(spot.axis) : node.size ?? 0;
  const inner: GridBranch = { type: 'branch', data: run, size: extent };
  const wrap: GridBranch = { type: 'branch', data: [inner], size: sum(run) };
  insert(wrap, side === 'start' ? 0 : 1, leaf, extent, spot.share);
  node.data.splice(first, run.length, wrap);
  return true;
}

/**
 * Where a hidden panel goes when it is shown again, in the layout as it is now: among its old
 * tabs if one of them is open, else beside what is left of an old neighbour, else nowhere in
 * particular. The layout given is not changed.
 */
export function placeBack(layout: DockLayout, hidden: HiddenPanel): Placement {
  if (!isLayout(layout) || hidden.id in layout.panels || panelsOf(layout.grid.root).includes(hidden.id)) return { kind: 'default' };
  const tab = tabPlace(layout, hidden);
  if (tab) return tab;
  const { spot } = hidden;
  const next = structuredClone(layout);
  const taken = new Set(leaves(next.grid.root).map((l) => l.data.id));
  let group = spot.group;
  for (let n = 1; taken.has(group); n += 1) group = `${spot.group}-${n}`;
  const leaf: GridLeaf = { type: 'leaf', data: { views: [hidden.id], activeView: hidden.id, id: group } };
  // The nearest neighbour that is still there, on either side.
  let placed = false;
  for (let i = 0; !placed && i < Math.max(spot.after.length, spot.before.length); i += 1) {
    placed = besidePlace(next, leaf, spot, spot.after[i] ?? [], 'start') || besidePlace(next, leaf, spot, spot.before[i] ?? [], 'end');
  }
  if (!placed) return { kind: 'default' };
  next.grid.root.size = next.grid.orientation === 'HORIZONTAL' ? next.grid.height : next.grid.width;
  next.panels[hidden.id] = hidden.panel;
  next.activeGroup = group;
  return { kind: 'layout', layout: next };
}

const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every((v) => typeof v === 'string');
const lists = (value: unknown): value is string[][] => Array.isArray(value) && value.every(strings);
function isHidden(value: unknown): value is HiddenPanel {
  const entry = value as HiddenPanel | null;
  const spot = entry?.spot;
  return typeof entry === 'object' && entry !== null && typeof entry.id === 'string'
    && typeof entry.panel === 'object' && entry.panel !== null
    && typeof spot === 'object' && spot !== null && typeof spot.group === 'string'
    && strings(spot.tabs) && lists(spot.before) && lists(spot.after)
    && (spot.axis === 'HORIZONTAL' || spot.axis === 'VERTICAL') && Number.isFinite(spot.share);
}

/** The hidden panels stored with a saved layout. The file is outside data: what does not fit is dropped. */
export function readHidden(saved: unknown): HiddenPanel[] {
  const list = (saved as { hidden?: unknown } | null)?.hidden;
  if (!Array.isArray(list)) return [];
  const open = (saved as { panels?: Record<string, unknown> }).panels ?? {};
  const seen = new Set<string>();
  return list.filter(isHidden).filter((entry) => {
    if (entry.id in open || seen.has(entry.id)) return false;
    seen.add(entry.id);
    return true;
  });
}
