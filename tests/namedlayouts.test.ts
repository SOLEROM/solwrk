import { describe, expect, it } from 'vitest';
import {
  LAYOUTS_MAX, MIGRATED_NAME, NAME_MAX, barSplit, cleanName, findLayout, infos, migrateLegacy, nameProblem, overrideOf, ownLayouts,
  putLayout, readStore, removeLayout, renameLayout, reorderLayout, type NamedStore,
} from '../shared/src/namedlayouts.js';

const layout = (tag: string): object => ({ grid: { root: tag }, panels: { [tag]: {} }, hidden: [] });
const store = (...names: string[]): NamedStore => ({ layouts: names.map((name, i) => ({ name, at: i + 1, layout: layout(name) })) });
const names = (s: NamedStore): string[] => s.layouts.map((l) => l.name);

describe('the name of a layout', () => {
  it('is trimmed, and runs of blanks become one space', () => {
    expect(cleanName('  two   screens\t wide ')).toBe('two screens wide');
    expect(cleanName(42)).toBe('');
  });

  it('must not be empty', () => {
    expect(nameProblem('', [])).toMatch(/name/i);
    expect(nameProblem('   ', [])).toMatch(/name/i);
    expect(nameProblem(undefined, [])).toMatch(/name/i);
  });

  it('must not be longer than the limit', () => {
    expect(nameProblem('x'.repeat(NAME_MAX), [])).toBeNull();
    expect(nameProblem('x'.repeat(NAME_MAX + 1), [])).toMatch(String(NAME_MAX));
  });

  it('must be one line of plain text', () => {
    expect(nameProblem('a\u0007b', [])).toMatch(/character/);
    expect(nameProblem('Größe ✓ 2', [])).toBeNull();
  });

  it('must not be taken, whatever the case', () => {
    expect(nameProblem('Review', ['review'])).toMatch(/already/);
    expect(nameProblem(' review ', ['Review'])).toMatch(/already/);
    expect(nameProblem('Review 2', ['review'])).toBeNull();
  });

  it('is not taken from a built-in layout of the bar where those are given as reserved (a rename)', () => {
    expect(nameProblem('worker grid', [], ['Manager focus', 'Worker grid'])).toMatch(/built-in/);
    expect(nameProblem('worker grid', [])).toBeNull(); // saving under it on purpose is allowed
  });
});

describe('a layout saved under the name of a built-in one', () => {
  const builtIns = ['Manager focus', 'Side by side'];
  it('is stored like any other, whatever the capitals', () => {
    const result = putLayout(store('Daily'), 'manager FOCUS', layout('x'), 5, false);
    expect(result.ok && names(result.store)).toEqual(['Daily', 'manager FOCUS']);
  });
  it('stands in for that built-in layout, and only for that one', () => {
    const list = infos(store('Daily', 'manager focus'));
    expect(overrideOf('Manager focus', list)).toEqual({ name: 'manager focus', at: 2 });
    expect(overrideOf('Side by side', list)).toBeNull();
    expect(overrideOf('Manager focus', [])).toBeNull();
  });
  it('has no button of its own beside the others', () => {
    const list = infos(store('Daily', 'manager focus', 'Wide', 'SIDE BY SIDE'));
    expect(ownLayouts(list, builtIns).map((l) => l.name)).toEqual(['Daily', 'Wide']);
    expect(ownLayouts(list, [])).toEqual(list); // the workload file names other built-ins now: all are its own again
  });
  it('gives the built-in one back when it is deleted or renamed', () => {
    const before = store('Daily', 'Manager focus');
    const removed = removeLayout(before, 'manager focus');
    expect(removed.ok && overrideOf('Manager focus', infos(removed.store))).toBeNull();
    const renamed = renameLayout(before, 'Manager focus', 'Mine');
    expect(renamed.ok && overrideOf('Manager focus', infos(renamed.store))).toBeNull();
    expect(renamed.ok && ownLayouts(infos(renamed.store), builtIns).map((l) => l.name)).toEqual(['Daily', 'Mine']);
  });
});

describe('the named layouts of one workload', () => {
  it('adds a layout at the end, under its cleaned name', () => {
    const before = store('a');
    const res = putLayout(before, '  b  b ', layout('b'), 50, false);
    expect(res.ok && names(res.store)).toEqual(['a', 'b b']);
    expect(res.ok && res.store.layouts[1]).toEqual({ name: 'b b', at: 50, layout: layout('b') });
    expect(names(before)).toEqual(['a']); // the store given is not changed
  });

  it('refuses a name that exists unless told to overwrite', () => {
    const res = putLayout(store('a', 'b'), 'A', layout('new'), 50, false);
    expect(res).toMatchObject({ ok: false, code: 'duplicate' });
  });

  it('overwrites in place and keeps the spelling of the name', () => {
    const res = putLayout(store('Alpha', 'b'), 'alpha', layout('new'), 50, true);
    expect(res.ok && res.store.layouts).toEqual([{ name: 'Alpha', at: 50, layout: layout('new') }, { name: 'b', at: 2, layout: layout('b') }]);
  });

  it('refuses a bad name and a layout that is not an object', () => {
    expect(putLayout(store(), ' ', layout('x'), 1, false)).toMatchObject({ ok: false, code: 'invalid' });
    expect(putLayout(store(), 'x', null, 1, false)).toMatchObject({ ok: false, code: 'invalid' });
    expect(putLayout(store(), 'x', [1], 1, false)).toMatchObject({ ok: false, code: 'invalid' });
  });

  it('holds a limited number, but an overwrite still works when full', () => {
    const full = store(...Array.from({ length: LAYOUTS_MAX }, (_, i) => `l${i}`));
    expect(putLayout(full, 'one more', layout('x'), 1, false)).toMatchObject({ ok: false, code: 'full' });
    expect(putLayout(full, 'l3', layout('x'), 1, true).ok).toBe(true);
  });

  it('renames in place', () => {
    const res = renameLayout(store('a', 'b', 'c'), 'B', ' bee ');
    expect(res.ok && names(res.store)).toEqual(['a', 'bee', 'c']);
    expect(res.ok && res.store.layouts[1].layout).toEqual(layout('b'));
  });

  it('lets a rename change only the case, but not take the name of another', () => {
    const cased = renameLayout(store('a', 'b'), 'a', 'A');
    expect(cased.ok && names(cased.store)).toEqual(['A', 'b']);
    expect(renameLayout(store('a', 'b'), 'a', 'B')).toMatchObject({ ok: false, code: 'duplicate' });
    expect(renameLayout(store('a', 'b'), 'a', '')).toMatchObject({ ok: false, code: 'invalid' });
    expect(renameLayout(store('a'), 'zzz', 'y')).toMatchObject({ ok: false, code: 'missing' });
  });

  it('removes one, and says so when it is not there', () => {
    const res = removeLayout(store('a', 'b'), 'A');
    expect(res.ok && names(res.store)).toEqual(['b']);
    expect(removeLayout(store('a'), 'b')).toMatchObject({ ok: false, code: 'missing' });
  });

  it('moves one a place up or down, and not past the ends', () => {
    const s = store('a', 'b', 'c');
    const down = reorderLayout(s, 'A', 1);
    expect(down.ok && names(down.store)).toEqual(['b', 'a', 'c']);
    const up = reorderLayout(s, 'c', -1);
    expect(up.ok && names(up.store)).toEqual(['a', 'c', 'b']);
    expect(names(s)).toEqual(['a', 'b', 'c']); // the store given is not changed
    expect(reorderLayout(s, 'a', -1)).toMatchObject({ ok: false, code: 'invalid' });
    expect(reorderLayout(s, 'c', 1)).toMatchObject({ ok: false, code: 'invalid' });
    expect(reorderLayout(s, 'zzz', 1)).toMatchObject({ ok: false, code: 'missing' });
  });

  it('finds a layout whatever the case, with its hidden panels as stored', () => {
    const s: NamedStore = { layouts: [{ name: 'Wide', at: 1, layout: { panels: {}, hidden: [{ id: 'term:x' }] } }] };
    expect(findLayout(s, 'wide')?.layout).toEqual({ panels: {}, hidden: [{ id: 'term:x' }] });
    expect(findLayout(s, 'narrow')).toBeNull();
  });

  it('lists names and times without the layouts', () => {
    expect(infos(store('a', 'b'))).toEqual([{ name: 'a', at: 1 }, { name: 'b', at: 2 }]);
  });
});

describe('reading the file of named layouts', () => {
  it('takes what fits and drops the rest', () => {
    const read = readStore({
      layouts: [
        { name: 'ok', at: 5, layout: layout('ok') },
        { name: 'OK', at: 6, layout: layout('dup') }, // the same name again
        { name: '', at: 5, layout: layout('x') },
        { name: 'no layout', at: 5 },
        { name: 'list', at: 5, layout: [] },
        'nonsense',
        { name: ' no  time ', layout: layout('t') },
      ],
    });
    expect(read.layouts).toEqual([{ name: 'ok', at: 5, layout: layout('ok') }, { name: 'no time', at: 0, layout: layout('t') }]);
  });

  it('is empty for anything that is not such a file', () => {
    for (const value of [null, undefined, 3, 'x', [], {}, { layouts: 'x' }]) expect(readStore(value).layouts).toEqual([]);
  });
});

describe('the one saved layout from before', () => {
  it('becomes a named layout, hidden panels and all', () => {
    const old = { grid: {}, panels: { 'term:a': {} }, hidden: [{ id: 'term:b' }] };
    expect(migrateLegacy(old, 77)).toEqual({ layouts: [{ name: MIGRATED_NAME, at: 77, layout: old }] });
  });

  it('is not taken over when there is none', () => {
    for (const value of [null, undefined, 'x', [], 4]) expect(migrateLegacy(value, 1).layouts).toEqual([]);
  });
});

describe('the layouts on the bottom bar', () => {
  const list = infos(store('a', 'b', 'c', 'd', 'e', 'f'));
  it('shows all when they fit', () => {
    expect(barSplit(list.slice(0, 3), 4)).toEqual({ shown: list.slice(0, 3), more: 0 });
  });
  it('shows the first ones and counts the rest', () => {
    expect(barSplit(list, 4)).toEqual({ shown: list.slice(0, 4), more: 2 });
  });
});
