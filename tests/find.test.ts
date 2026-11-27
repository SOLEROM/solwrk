import { describe, expect, it } from 'vitest';
import { countMatches, FIND_MAX, findLabel, findQuery, ignoresCase, searchArg } from '../shared/src/find.js';

describe('what may be searched for in a terminal', () => {
  it('takes one line of text up to the limit', () => {
    expect(findQuery('needle')).toBe('needle');
    expect(findQuery(' two words ')).toBe(' two words ');
    expect(findQuery('-x #{pane_id} $HOME \\ ; é 好')).toBe('-x #{pane_id} $HOME \\ ; é 好');
    expect(findQuery('a'.repeat(FIND_MAX))).toHaveLength(FIND_MAX);
  });

  it('refuses nothing, too much, control characters and what is not text', () => {
    for (const value of ['', 'a'.repeat(FIND_MAX + 1), 'a\nb', 'a\tb', 'a\u001b[31m', 'a\u0000', 'a\u007f', 7, null, undefined, ['a'], { q: 'a' }]) {
      expect(findQuery(value), JSON.stringify(value)).toBeNull();
    }
  });

  it('keeps a closing semicolon as text for tmux, and changes nothing else', () => {
    expect(searchArg('done;')).toBe('done\\;');
    expect(searchArg(';')).toBe('\\;');
    expect(searchArg('a;b')).toBe('a;b');
    expect(searchArg('-flag')).toBe('-flag');
  });
});

describe('counting the matches in a captured history', () => {
  const history = ['line 1 needle', 'Needle and needle', 'NEEDLE', '', 'nee', 'dle'].join('\n');

  it('ignores case only when the text has no capital letter, like tmux', () => {
    expect(ignoresCase('needle')).toBe(true);
    expect(ignoresCase('Needle')).toBe(false);
    expect(countMatches(history, 'needle')).toBe(4);
    expect(countMatches(history, 'Needle')).toBe(1);
    expect(countMatches(history, 'NEEDLE')).toBe(1);
  });

  it('counts each place once, and no match across two rows', () => {
    expect(countMatches('aaaa\naa', 'aa')).toBe(3);
    expect(countMatches('ab\nab', 'b\na')).toBe(0);
    expect(countMatches(history, 'needle and')).toBe(1);
    expect(countMatches(history, 'absent')).toBe(0);
    expect(countMatches('', 'a')).toBe(0);
    expect(countMatches('abc', '')).toBe(0);
  });

  it('takes the text as it is, not as a pattern', () => {
    expect(countMatches('a.c abc x[1] x1', 'a.c')).toBe(1);
    expect(countMatches('a.c abc x[1] x1', 'x[1]')).toBe(1);
  });
});

describe('what the find bar says', () => {
  it('names the count, or only that something was found', () => {
    expect(findLabel(false, null)).toBe('no match');
    expect(findLabel(false, 3)).toBe('no match');
    expect(findLabel(true, 1)).toBe('1 match');
    expect(findLabel(true, 17)).toBe('17 matches');
    expect(findLabel(true, null)).toBe('found');
    expect(findLabel(true, 0)).toBe('found');
  });
});
