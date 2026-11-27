import { describe, expect, it } from 'vitest';
import {
  EMPTY_VIEW, activeFilters, applyView, cellText, countText, facet, isDefault, isFiltered, matchesSearch, nextSort,
  parseView, sortRows, toggle, type BoardViewState,
} from '../shared/src/boardview.js';

const RULES = { statusEnum: ['open', 'claimed', 'blocked', 'done', 'dropped'], frontField: 'target' };
const view = (part: Partial<BoardViewState>): BoardViewState => ({ ...EMPTY_VIEW, ...part });
const ids = (rows: Record<string, unknown>[]): unknown[] => rows.map((r) => r.id);

// In the order the backend sends them: by priority, then status.
const ROWS = [
  { id: 'T10', title: 'Read the gateway logs', status: 'open', priority: 1, owner: 'wrk-gateway', target: 'gateway' },
  { id: 'T2', title: 'Check the ingest queue', status: 'done', priority: 1, owner: 'wrk-ingest', target: 'ingest', objective: 'Find the stuck CONSUMER' },
  { id: 'T1', title: 'Compare both', status: 'claimed', priority: 2, owner: 'wrk-gateway', target: 'gateway' },
  { id: 'T3', title: 'Write the report', status: 'open', priority: 10 },
  { id: 'T20', title: 'gateway retry policy', status: 'blocked', owner: 'wrk-ingest', target: 'ingest' },
  { id: 'T4', title: 'Old idea', status: 'parked', priority: 3, owner: '' },
];

describe('board view: sort', () => {
  it('cycles a header click: ascending, descending, back to the board order', () => {
    expect(nextSort(null, 'id')).toEqual({ column: 'id', dir: 'asc' });
    expect(nextSort({ column: 'id', dir: 'asc' }, 'id')).toEqual({ column: 'id', dir: 'desc' });
    expect(nextSort({ column: 'id', dir: 'desc' }, 'id')).toBeNull();
    expect(nextSort({ column: 'id', dir: 'desc' }, 'title')).toEqual({ column: 'title', dir: 'asc' });
  });

  it('keeps the order it was given without a sort, and never changes the input', () => {
    const before = ids(ROWS);
    expect(ids(sortRows(ROWS, null, RULES.statusEnum))).toEqual(before);
    sortRows(ROWS, { column: 'id', dir: 'asc' }, RULES.statusEnum);
    expect(ids(ROWS)).toEqual(before);
  });

  it('sorts ids as a person reads them: T2 before T10', () => {
    expect(ids(sortRows(ROWS, { column: 'id', dir: 'asc' }, RULES.statusEnum))).toEqual(['T1', 'T2', 'T3', 'T4', 'T10', 'T20']);
    expect(ids(sortRows(ROWS, { column: 'id', dir: 'desc' }, RULES.statusEnum))).toEqual(['T20', 'T10', 'T4', 'T3', 'T2', 'T1']);
  });

  it('sorts numbers as numbers and puts rows without a value last, in both directions', () => {
    expect(ids(sortRows(ROWS, { column: 'priority', dir: 'asc' }, RULES.statusEnum))).toEqual(['T10', 'T2', 'T1', 'T4', 'T3', 'T20']);
    expect(ids(sortRows(ROWS, { column: 'priority', dir: 'desc' }, RULES.statusEnum))).toEqual(['T3', 'T4', 'T1', 'T10', 'T2', 'T20']);
  });

  it('is stable: rows that compare equal keep the board order, also when reversed', () => {
    expect(ids(sortRows(ROWS, { column: 'owner', dir: 'asc' }, RULES.statusEnum))).toEqual(['T10', 'T1', 'T2', 'T20', 'T3', 'T4']);
    expect(ids(sortRows(ROWS, { column: 'owner', dir: 'desc' }, RULES.statusEnum))).toEqual(['T2', 'T20', 'T10', 'T1', 'T3', 'T4']);
  });

  it('sorts status in the order of status_enum, a status outside it after those', () => {
    expect(sortRows(ROWS, { column: 'status', dir: 'asc' }, RULES.statusEnum).map((r) => r.status))
      .toEqual(['open', 'open', 'claimed', 'blocked', 'done', 'parked']);
    expect(sortRows(ROWS, { column: 'status', dir: 'desc' }, RULES.statusEnum).map((r) => r.status))
      .toEqual(['parked', 'done', 'blocked', 'claimed', 'open', 'open']);
  });

  it('sorts text without regard to case, and values that are not text by what the cell shows', () => {
    const rows = [{ id: 'a', title: 'beta' }, { id: 'b', title: 'Alpha' }, { id: 'c', title: 'gamma' }];
    expect(ids(sortRows(rows, { column: 'title', dir: 'asc' }, []))).toEqual(['b', 'a', 'c']);
    const mixed = [{ id: 'a', v: ['t2'] }, { id: 'b', v: 7 }, { id: 'c', v: 'x' }, { id: 'd', v: null }];
    expect(ids(sortRows(mixed, { column: 'v', dir: 'asc' }, []))).toEqual(['b', 'a', 'c', 'd']);
    expect(cellText(['t2'])).toBe('["t2"]');
    expect(cellText(undefined)).toBe('');
  });
});

describe('board view: filter and search', () => {
  it('offers the values the ledger holds, with counts; status in status_enum order', () => {
    expect(facet(ROWS, 'status', [], RULES.statusEnum)).toEqual([
      { value: 'open', count: 2 }, { value: 'claimed', count: 1 }, { value: 'blocked', count: 1 },
      { value: 'done', count: 1 }, { value: 'parked', count: 1 },
    ]);
    expect(facet(ROWS, 'owner', [])).toEqual([
      { value: 'wrk-gateway', count: 2 }, { value: 'wrk-ingest', count: 2 }, { value: '', count: 2 },
    ]);
    expect(facet(ROWS, 'target', []).map((f) => f.value)).toEqual(['gateway', 'ingest', '']);
  });

  it('keeps a chosen value that left the ledger on offer, with a count of 0', () => {
    expect(facet(ROWS, 'owner', ['wrk-gone'])).toContainEqual({ value: 'wrk-gone', count: 0 });
    expect(facet(ROWS, 'status', ['dropped'], RULES.statusEnum).map((f) => f.value))
      .toEqual(['open', 'claimed', 'blocked', 'done', 'dropped', 'parked']);
    expect(facet([], 'owner', [])).toEqual([]);
  });

  it('filters by status, front and owner; several values of one filter are alternatives', () => {
    expect(ids(applyView(ROWS, view({ status: ['open'] }), RULES))).toEqual(['T10', 'T3']);
    expect(ids(applyView(ROWS, view({ status: ['open', 'done'] }), RULES))).toEqual(['T10', 'T2', 'T3']);
    expect(ids(applyView(ROWS, view({ front: ['ingest'] }), RULES))).toEqual(['T2', 'T20']);
    expect(ids(applyView(ROWS, view({ owner: ['wrk-gateway'] }), RULES))).toEqual(['T10', 'T1']);
    expect(ids(applyView(ROWS, view({ front: ['gateway'] }), { ...RULES, frontField: 'owner' }))).toEqual([]);
  });

  it('finds rows without an owner or a front under the empty value', () => {
    expect(ids(applyView(ROWS, view({ owner: [''] }), RULES))).toEqual(['T3', 'T4']);
    expect(ids(applyView(ROWS, view({ front: [''] }), RULES))).toEqual(['T3', 'T4']);
  });

  it('searches id, title and objective, without regard to case; every word must be found', () => {
    expect(ids(applyView(ROWS, view({ search: 'GATEWAY' }), RULES))).toEqual(['T10', 'T20']);
    expect(ids(applyView(ROWS, view({ search: 'consumer' }), RULES))).toEqual(['T2']);
    expect(ids(applyView(ROWS, view({ search: 't2' }), RULES))).toEqual(['T2', 'T20']);
    expect(ids(applyView(ROWS, view({ search: '  logs   gateway ' }), RULES))).toEqual(['T10']);
    expect(ids(applyView(ROWS, view({ search: 'wrk-ingest' }), RULES))).toEqual([]); // the owner is not searched
    expect(matchesSearch({ id: 'x' }, '   ')).toBe(true);
  });

  it('combines filters, search and sort', () => {
    const v = view({ status: ['open', 'claimed', 'blocked'], owner: ['wrk-gateway', 'wrk-ingest'], search: 'gateway', sort: { column: 'id', dir: 'desc' } });
    expect(ids(applyView(ROWS, v, RULES))).toEqual(['T20', 'T10']);
  });

  it('a filter value that left the ledger matches nothing, and says so by name', () => {
    const v = view({ owner: ['wrk-gone'] });
    expect(applyView(ROWS, v, RULES)).toEqual([]);
    expect(activeFilters(v, RULES.frontField)).toEqual(['owner wrk-gone']);
  });

  it('names what narrows the view, for the empty state', () => {
    const v = view({ status: ['open', 'done'], front: [''], owner: ['wrk-a'], search: ' logs ', sort: { column: 'id', dir: 'asc' } });
    expect(activeFilters(v, 'target')).toEqual(['status open or done', 'target (none)', 'owner wrk-a', 'search "logs"']);
    expect(activeFilters(EMPTY_VIEW, 'target')).toEqual([]);
  });
});

describe('board view: state', () => {
  it('tells a narrowed view from a sorted one', () => {
    expect(isFiltered(EMPTY_VIEW)).toBe(false);
    expect(isDefault(EMPTY_VIEW)).toBe(true);
    const sorted = view({ sort: { column: 'id', dir: 'asc' } });
    expect(isFiltered(sorted)).toBe(false);
    expect(isDefault(sorted)).toBe(false);
    expect(isFiltered(view({ search: 'x' }))).toBe(true);
    expect(isFiltered(view({ search: '  ' }))).toBe(false);
    expect(isFiltered(view({ owner: [''] }))).toBe(true);
  });

  it('toggles a value in a filter without changing the list it got', () => {
    const list = ['open'];
    expect(toggle(list, 'done')).toEqual(['open', 'done']);
    expect(toggle(list, 'open')).toEqual([]);
    expect(list).toEqual(['open']);
  });

  it('words the count', () => {
    expect(countText(3, 40)).toBe('3 of 40 tasks');
    expect(countText(0, 1)).toBe('0 of 1 task');
  });

  it('reads a stored view back, and falls back to the plain view on anything else', () => {
    const v = view({ status: ['open'], front: [''], search: 'logs', sort: { column: 'id', dir: 'desc' } });
    expect(parseView(JSON.stringify(v))).toEqual(v);
    expect(parseView(null)).toEqual(EMPTY_VIEW);
    expect(parseView('not json')).toEqual(EMPTY_VIEW);
    expect(parseView('[1]')).toEqual(EMPTY_VIEW);
    expect(parseView(JSON.stringify({ status: 'open', owner: [1, 'a', 'a'], search: 7, sort: { column: 'id', dir: 'up' } })))
      .toEqual(view({ owner: ['a'] }));
    expect(parseView(JSON.stringify({ sort: { column: '', dir: 'asc' } })).sort).toBeNull();
  });
});
