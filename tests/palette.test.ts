import { describe, expect, it } from 'vitest';
import { markParts, moveSelection, rankEntries } from '../shared/src/palette.js';

const ITEMS = [
  { title: 'Command palette' }, { title: 'Open the board' }, { title: 'Open Help' }, { title: 'Open Config' },
  { title: 'mgr', keywords: 'role demo claude' }, { title: 'wrk-gateway', keywords: 'role demo claude' }, { title: 'wrk-ingest', keywords: 'role demo claude' },
  { title: 'Layout: Manager focus' }, { title: 'Hide the panel' }, { title: 'Maximize or restore the panel' }, { title: 'Stop all roles…' },
];
const titles = (query: string, limit?: number): string[] => rankEntries(ITEMS, query, limit).map((r) => r.item.title);

describe('palette: filter and rank', () => {
  it('shows everything, in the order given, for an empty query', () => {
    expect(titles('')).toEqual(ITEMS.map((i) => i.title));
    expect(titles('   ')).toEqual(ITEMS.map((i) => i.title));
    expect(titles('', 3)).toHaveLength(3);
  });

  it('finds by a part of the title, case ignored', () => {
    expect(titles('BOARD')).toEqual(['Open the board']);
    expect(titles('gate')).toEqual(['wrk-gateway']);
    expect(titles('zzz')).toEqual([]);
  });

  it('puts a title that starts with the query before one that only holds it', () => {
    expect(titles('m').slice(0, 2)).toEqual(['mgr', 'Maximize or restore the panel']);
    expect(titles('open')).toEqual(['Open Help', 'Open Config', 'Open the board']);
    expect(titles('wrk')).toEqual(['wrk-ingest', 'wrk-gateway']); // the shorter title first
  });

  it('prefers the start of a word to the middle of one', () => {
    expect(titles('or').slice(0, 2)).toEqual(['Maximize or restore the panel', 'Stop all roles…']); // a word, then letters in order
    expect(titles('pa')[0]).toBe('Hide the panel'); // two word starts: the shorter title
  });

  it('wants every word of the query, in any order', () => {
    expect(titles('panel hide')).toEqual(['Hide the panel']);
    expect(titles('focus layout')).toEqual(['Layout: Manager focus']);
    expect(titles('panel zzz')).toEqual([]);
  });

  it('finds letters in order when no part matches (fuzzy), after the real matches', () => {
    expect(titles('wgw')).toEqual(['wrk-gateway']);
    expect(titles('cfg')).toContain('Open Config');
    const got = titles('hlp');
    expect(got[0]).toBe('Open Help');
  });

  it('finds by keywords too, after the titles', () => {
    const got = titles('role');
    expect(got[0]).toBe('Stop all roles…');
    expect(got).toEqual(expect.arrayContaining(['mgr', 'wrk-gateway', 'wrk-ingest']));
    expect(titles('demo mgr')).toEqual(['mgr']);
  });

  it('says which letters of the title matched', () => {
    const [hit] = rankEntries(ITEMS, 'board');
    expect(markParts(hit.item.title, hit.marks)).toEqual([{ text: 'Open the ', hit: false }, { text: 'board', hit: true }]);
    const [fuzzy] = rankEntries(ITEMS, 'wgw');
    expect(markParts(fuzzy.item.title, fuzzy.marks).filter((p) => p.hit).map((p) => p.text).join('')).toBe('wgw');
    expect(markParts('mgr', [])).toEqual([{ text: 'mgr', hit: false }]);
  });

  it('never changes the list it was given', () => {
    const before = ITEMS.map((i) => i.title);
    rankEntries(ITEMS, 'o');
    expect(ITEMS.map((i) => i.title)).toEqual(before);
  });
});

describe('palette: the selection', () => {
  it('moves and wraps', () => {
    expect(moveSelection(0, 1, 3)).toBe(1);
    expect(moveSelection(2, 1, 3)).toBe(0);
    expect(moveSelection(0, -1, 3)).toBe(2);
    expect(moveSelection(5, 1, 0)).toBe(0);
    expect(moveSelection(9, 0, 3)).toBe(2); // the list got shorter
  });
});
