import { describe, expect, it } from 'vitest';
import { placeBack, readHidden, spotOf, type DockLayout, type GridNode, type HiddenPanel, type Orientation } from '../shared/src/hidepanel.js';

// Small builders for a serialized Dockview layout.
let nextGroup = 1;
const leaf = (views: string[], size: number, id = `g${nextGroup++}`): GridNode => ({ type: 'leaf', data: { views, activeView: views[0], id }, size });
const branch = (data: GridNode[], size: number): GridNode => ({ type: 'branch', data, size });
function layoutOf(orientation: Orientation, children: GridNode[], width = 1000, height = 600): DockLayout {
  const panels: Record<string, unknown> = {};
  const collect = (node: GridNode): void => {
    if (node.type === 'leaf') node.data.views.forEach((id) => { panels[id] = { id, contentComponent: 'terminal', title: id }; });
    else node.data.forEach(collect);
  };
  children.forEach(collect);
  return { grid: { root: branch(children, orientation === 'HORIZONTAL' ? height : width), width, height, orientation }, panels };
}

/** What Dockview does when a panel closes, for the cases the tests need: the entry leaves `panels` and the grid is given as it is afterwards. */
const hide = (before: DockLayout, id: string): HiddenPanel => ({ id, panel: before.panels[id], spot: spotOf(before, id)! });

/** The grid as nested arrays of group views, to compare shapes without sizes. */
const shape = (node: GridNode): unknown => (node.type === 'leaf' ? node.data.views.join('+') : node.data.map(shape));
const sizes = (node: GridNode): number[] => (node.type === 'branch' ? node.data.map((n) => n.size ?? 0) : []);

describe('where a panel sits, remembered when it is hidden', () => {
  it('knows nothing of a panel that is not in the layout', () => {
    expect(spotOf(layoutOf('HORIZONTAL', [leaf(['a'], 1000)]), 'x')).toBeNull();
  });

  it('remembers the tabs of its group and the neighbours of the group', () => {
    const layout = layoutOf('HORIZONTAL', [leaf(['mgr'], 600, 'L'), branch([leaf(['a', 'b', 'c'], 300, 'T'), leaf(['d'], 300, 'B')], 400)]);
    expect(spotOf(layout, 'b')).toEqual({ group: 'T', tabs: ['a', 'b', 'c'], axis: 'VERTICAL', before: [], after: [['d']], share: 0.5 });
    expect(spotOf(layout, 'mgr')).toEqual({ group: 'L', tabs: ['mgr'], axis: 'HORIZONTAL', before: [], after: [['a', 'b', 'c', 'd']], share: 0.6 });
  });

  it('has no neighbours when its group fills the dock', () => {
    expect(spotOf(layoutOf('VERTICAL', [leaf(['a'], 600, 'only')]), 'a')).toMatchObject({ before: [], after: [], tabs: ['a'] });
  });
});

describe('putting a hidden panel back', () => {
  it('goes back among its tabs, at its old index', () => {
    const before = layoutOf('HORIZONTAL', [leaf(['mgr'], 600), leaf(['a', 'b', 'c'], 400, 'T')]);
    const now = layoutOf('HORIZONTAL', [leaf(['mgr'], 600), leaf(['a', 'c'], 400, 'T')]);
    expect(placeBack(now, hide(before, 'b'))).toEqual({ kind: 'tab', group: 'T', index: 1 });
    expect(placeBack(layoutOf('HORIZONTAL', [leaf(['mgr'], 600), leaf(['b', 'c'], 400, 'T')]), hide(before, 'a'))).toEqual({ kind: 'tab', group: 'T', index: 0 });
  });

  it('follows its tabs when their group moved or lost members', () => {
    const before = layoutOf('HORIZONTAL', [leaf(['mgr'], 600), leaf(['a', 'b', 'c'], 400, 'T')]);
    const now = layoutOf('VERTICAL', [leaf(['x', 'c'], 300, 'other'), leaf(['mgr'], 300)]);
    expect(placeBack(now, hide(before, 'b'))).toEqual({ kind: 'tab', group: 'other', index: 1 });
  });

  it('does not join a group that only took over the old group id', () => {
    const before = layoutOf('HORIZONTAL', [leaf(['mgr'], 600, 'L'), leaf(['a'], 400, 'R')]);
    const now = layoutOf('HORIZONTAL', [leaf(['zzz'], 1000, 'L')]); // mgr and a are gone; a new group reuses "L"
    expect(placeBack(now, hide(before, 'mgr'))).toEqual({ kind: 'default' });
  });

  it('gets its own column back beside a single neighbour', () => {
    const before = layoutOf('HORIZONTAL', [leaf(['mgr'], 600, 'L'), leaf(['a'], 400, 'R')]);
    const now = layoutOf('HORIZONTAL', [leaf(['a'], 1000, 'R')]); // what is left after hiding mgr
    const back = placeBack(now, hide(before, 'mgr'));
    if (back.kind !== 'layout') throw new Error(back.kind);
    expect(back.layout.grid.orientation).toBe('HORIZONTAL');
    expect(shape(back.layout.grid.root)).toEqual(['mgr', 'a']);
    expect(sizes(back.layout.grid.root)).toEqual([600, 400]);
    expect(back.layout.panels.mgr).toEqual(before.panels.mgr);
    expect(back.layout.activeGroup).toBe('L');
    expect(now.panels.mgr).toBeUndefined(); // the layout given is not changed
    expect(shape(now.grid.root)).toEqual(['a']);
  });

  it('turns the root when the dock was left with one group in the other orientation', () => {
    const before = layoutOf('HORIZONTAL', [leaf(['mgr'], 600, 'L'), leaf(['a'], 400, 'R')]);
    const now = layoutOf('VERTICAL', [leaf(['a'], 600, 'R')]);
    const back = placeBack(now, hide(before, 'mgr'));
    if (back.kind !== 'layout') throw new Error(back.kind);
    expect(back.layout.grid.orientation).toBe('HORIZONTAL');
    expect(shape(back.layout.grid.root)).toEqual(['mgr', 'a']);
    expect(sizes(back.layout.grid.root)).toEqual([600, 400]);
    expect(back.layout.grid.root.size).toBe(600); // a horizontal root is as high as the dock
  });

  it('gets the wide left column back beside a whole stack (manager focus)', () => {
    const before = layoutOf('HORIZONTAL', [leaf(['mgr'], 560, 'L'), branch([leaf(['a'], 200), leaf(['b'], 200), leaf(['c'], 200)], 440)]);
    const now = layoutOf('VERTICAL', [leaf(['a'], 200), leaf(['b'], 200), leaf(['c'], 200)]); // the stack became the root
    const back = placeBack(now, hide(before, 'mgr'));
    if (back.kind !== 'layout') throw new Error(back.kind);
    expect(back.layout.grid.orientation).toBe('HORIZONTAL');
    expect(shape(back.layout.grid.root)).toEqual(['mgr', ['a', 'b', 'c']]);
    expect(sizes(back.layout.grid.root)).toEqual([560, 440]);
    expect(sizes(back.layout.grid.root.data[1] as GridNode)).toEqual([200, 200, 200]);
  });

  it('goes back between its neighbours in a stack of three', () => {
    const before = layoutOf('HORIZONTAL', [leaf(['mgr'], 600), branch([leaf(['a'], 200), leaf(['b'], 200, 'B'), leaf(['c'], 200)], 400)]);
    const now = layoutOf('HORIZONTAL', [leaf(['mgr'], 600), branch([leaf(['a'], 300), leaf(['c'], 300)], 400)]);
    const back = placeBack(now, hide(before, 'b'));
    if (back.kind !== 'layout') throw new Error(back.kind);
    expect(shape(back.layout.grid.root)).toEqual(['mgr', ['a', 'b', 'c']]);
    expect(sizes(back.layout.grid.root.data[1] as GridNode)).toEqual([200, 200, 200]);
  });

  it('splits the neighbour again when the pair had collapsed into the row above', () => {
    // mgr | (a over b): hiding b leaves mgr | a in one row
    const before = layoutOf('HORIZONTAL', [leaf(['mgr'], 600), branch([leaf(['a'], 300, 'A'), leaf(['b'], 300, 'B')], 400)]);
    const now = layoutOf('HORIZONTAL', [leaf(['mgr'], 600), leaf(['a'], 400, 'A')]);
    const back = placeBack(now, hide(before, 'b'));
    if (back.kind !== 'layout') throw new Error(back.kind);
    expect(shape(back.layout.grid.root)).toEqual(['mgr', ['a', 'b']]);
    expect(sizes(back.layout.grid.root)).toEqual([600, 400]);
    expect(sizes(back.layout.grid.root.data[1] as GridNode)).toEqual([300, 300]);
  });

  it('wraps only its old neighbours when they merged into a longer row', () => {
    // p | (x over (a | b)) | q, all in one row once x is hidden: p | a | b | q
    const before = layoutOf('HORIZONTAL', [leaf(['p'], 200), branch([leaf(['x'], 150, 'X'), branch([leaf(['a'], 300), leaf(['b'], 300)], 450)], 600), leaf(['q'], 200)]);
    const now = layoutOf('HORIZONTAL', [leaf(['p'], 200), leaf(['a'], 300), leaf(['b'], 300), leaf(['q'], 200)]);
    const back = placeBack(now, hide(before, 'x'));
    if (back.kind !== 'layout') throw new Error(back.kind);
    expect(shape(back.layout.grid.root)).toEqual(['p', ['x', ['a', 'b']], 'q']);
    expect(sizes(back.layout.grid.root)).toEqual([200, 600, 200]);
    expect(sizes(back.layout.grid.root.data[1] as GridNode)).toEqual([150, 450]);
  });

  it('uses the neighbour on the other side when the first one is gone', () => {
    const before = layoutOf('HORIZONTAL', [leaf(['a'], 300), leaf(['x'], 400, 'X'), leaf(['b'], 300)]);
    const now = layoutOf('HORIZONTAL', [leaf(['a'], 1000)]); // b was closed too
    const back = placeBack(now, hide(before, 'x'));
    if (back.kind !== 'layout') throw new Error(back.kind);
    expect(shape(back.layout.grid.root)).toEqual(['a', 'x']);
    expect(sizes(back.layout.grid.root)).toEqual([600, 400]);
  });

  it('goes beside a farther neighbour when the nearest ones are hidden or closed too', () => {
    const before = layoutOf('VERTICAL', [leaf(['a'], 150, 'A'), leaf(['b'], 150), leaf(['c'], 150), leaf(['d'], 150)]);
    expect(spotOf(before, 'b')).toMatchObject({ before: [['a']], after: [['c'], ['d']] });
    const now = layoutOf('VERTICAL', [leaf(['d'], 600)]);
    const back = placeBack(now, hide(before, 'a'));
    if (back.kind !== 'layout') throw new Error(back.kind);
    expect(shape(back.layout.grid.root)).toEqual(['a', 'd']);
    expect(sizes(back.layout.grid.root)).toEqual([150, 450]);
  });

  it('takes a group id that is free when the old one is in use', () => {
    const before = layoutOf('HORIZONTAL', [leaf(['mgr'], 600, 'L'), leaf(['a'], 400, 'R')]);
    const now = layoutOf('HORIZONTAL', [leaf(['a'], 1000, 'L')]);
    const back = placeBack(now, hide(before, 'mgr'));
    if (back.kind !== 'layout') throw new Error(back.kind);
    const ids = back.layout.grid.root.type === 'branch' ? back.layout.grid.root.data.map((n) => (n.type === 'leaf' ? n.data.id : '')) : [];
    expect(new Set(ids).size).toBe(2);
    expect(ids[1]).toBe('L');
  });

  it('falls back to the place of a new panel when nothing it knew is left', () => {
    const before = layoutOf('HORIZONTAL', [leaf(['mgr'], 600), leaf(['a'], 400)]);
    expect(placeBack(layoutOf('VERTICAL', [leaf(['z'], 600)]), hide(before, 'mgr'))).toEqual({ kind: 'default' });
    expect(placeBack(layoutOf('VERTICAL', []), hide(before, 'mgr'))).toEqual({ kind: 'default' });
    const alone = layoutOf('VERTICAL', [leaf(['a'], 600)]);
    expect(placeBack(layoutOf('VERTICAL', []), hide(alone, 'a'))).toEqual({ kind: 'default' });
  });

  it('leaves a panel that is open where it is', () => {
    const layout = layoutOf('HORIZONTAL', [leaf(['mgr'], 600), leaf(['a'], 400)]);
    expect(placeBack(layout, hide(layout, 'mgr'))).toEqual({ kind: 'default' });
  });
});

describe('the hidden panels stored with a layout', () => {
  const layout = layoutOf('HORIZONTAL', [leaf(['mgr'], 600, 'L'), leaf(['a'], 400, 'R')]);
  const entry = hide(layout, 'mgr');

  it('reads back what was stored', () => {
    expect(readHidden({ panels: { a: {} }, hidden: [entry] })).toEqual([entry]);
  });

  it('is empty for a layout from before, or one that is not a layout', () => {
    expect(readHidden({ panels: {} })).toEqual([]);
    expect(readHidden(null)).toEqual([]);
    expect(readHidden({ hidden: 'x' })).toEqual([]);
  });

  it('drops entries that are malformed, doubled, or open in that layout', () => {
    const bad = [{ id: 7 }, null, { id: 'x', panel: {}, spot: { group: 'g', tabs: 'no' } }, { id: 'y', panel: {}, spot: { ...entry.spot, axis: 'DIAGONAL' } }];
    expect(readHidden({ panels: {}, hidden: [...bad, entry, entry] })).toEqual([entry]);
    expect(readHidden({ panels: { mgr: {} }, hidden: [entry] })).toEqual([]);
  });
});
