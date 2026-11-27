import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  STATE_SEARCH, StateSearchRun, foldCase, groupByRoot, hitParts, lineMatches, stateQuery, summaryText, truncationText,
} from '../shared/src/statesearch.js';
import { isolate, makeProject, TEAM } from './helpers.js';

const { dir } = isolate('statesearch');
const { searchState } = await import('../backend/src/statesearch.js');
const { FileError } = await import('../backend/src/files.js');
const { loadWorkload } = await import('../shared/src/spec.js');

const SMALL = { ...STATE_SEARCH, fileBytes: 100, files: 3, totalBytes: 150, matches: 5, perFile: 3 };

describe('what may be searched for in the state folders', () => {
  it('takes one line of text of a sane length, without the blanks around it', () => {
    expect(stateQuery('  gateway  ')).toBe('gateway');
    expect(stateQuery('two words')).toBe('two words');
    expect(stateQuery('a')).toBeNull(); // too short to be worth a walk over every file
    expect(stateQuery('   ')).toBeNull();
    expect(stateQuery('')).toBeNull();
    expect(stateQuery('x'.repeat(STATE_SEARCH.queryMax))).toHaveLength(STATE_SEARCH.queryMax);
    expect(stateQuery('x'.repeat(STATE_SEARCH.queryMax + 1))).toBeNull();
    expect(stateQuery('two\nlines')).toBeNull();
    expect(stateQuery('nul\u0000')).toBeNull();
    expect(stateQuery(undefined)).toBeNull();
    expect(stateQuery(['ab'])).toBeNull();
    expect(stateQuery(42)).toBeNull();
  });

  it('takes the text as text: nothing in it is a pattern', () => {
    expect(stateQuery('(a+)+$')).toBe('(a+)+$');
    expect(lineMatches('x (a+)+$ y\naaaaaaaaaaaaaaaaaaaaaaaaaaaa!', '(a+)+$', 10).matches.map((m) => m.line)).toEqual([1]);
    expect(lineMatches('a.c\nabc', 'a.c', 10).matches.map((m) => m.line)).toEqual([1]);
  });
});

describe('the matching lines of one file', () => {
  it('ignores case and keeps the place of every hit', () => {
    expect(foldCase('GateWay')).toBe('gateway');
    expect(foldCase('İx')).toHaveLength(2); // a letter whose lower case is longer stays as it is
    const { matches, more } = lineMatches('# Gateway\n\nthe gateway and the GATEWAY\nnothing\n', 'gateWAY', 10);
    expect(more).toBe(false);
    expect(matches).toEqual([
      { line: 1, text: '# Gateway', hits: [[2, 9]], cutStart: false, cutEnd: false },
      { line: 3, text: 'the gateway and the GATEWAY', hits: [[4, 11], [20, 27]], cutStart: false, cutEnd: false },
    ]);
  });

  it('counts lines with any line end, and a last line without one', () => {
    expect(lineMatches('a\r\nfoo\r\nb\r\nfoo', 'foo', 10).matches.map((m) => [m.line, m.text])).toEqual([[2, 'foo'], [4, 'foo']]);
    expect(lineMatches('İİ foo\nfoo', 'foo', 10).matches.map((m) => [m.line, m.hits])).toEqual([[1, [[3, 6]]], [2, [[0, 3]]]]);
    expect(lineMatches('', 'foo', 10)).toEqual({ matches: [], more: false });
    expect(lineMatches('aaaa', 'aa', 10).matches[0].hits).toEqual([[0, 2], [2, 4]]); // hits do not overlap
  });

  it('stops at the room it is given and says that there was more', () => {
    const text = 'foo\n'.repeat(5);
    expect(lineMatches(text, 'foo', 5)).toMatchObject({ more: false });
    const cut = lineMatches(text, 'foo', 2);
    expect(cut.matches.map((m) => m.line)).toEqual([1, 2]);
    expect(cut.more).toBe(true);
    expect(lineMatches(text, 'foo', 0)).toEqual({ matches: [], more: true });
    expect(lineMatches('bar', 'foo', 0)).toEqual({ matches: [], more: false });
  });

  it('shows a window of a long line, with the hit inside', () => {
    const line = `${'a'.repeat(1000)}NEEDLE${'b'.repeat(1000)}`;
    const [m] = lineMatches(line, 'needle', 10).matches;
    expect(m.text.length).toBe(STATE_SEARCH.snippet);
    expect(m.cutStart).toBe(true);
    expect(m.cutEnd).toBe(true);
    expect(m.hits).toHaveLength(1);
    expect(m.text.slice(m.hits[0][0], m.hits[0][1])).toBe('NEEDLE');
    const atEnd = lineMatches(`${'a'.repeat(1000)}needle`, 'needle', 10).matches[0];
    expect(atEnd).toMatchObject({ cutStart: true, cutEnd: false });
    expect(atEnd.text.endsWith('needle')).toBe(true);
    // a second hit outside the window is not marked; one across its edge is marked up to the edge
    const two = lineMatches(`needle${'a'.repeat(STATE_SEARCH.snippet - 9)}needle${'a'.repeat(500)}needle`, 'needle', 10).matches[0];
    expect(two.cutStart).toBe(false);
    expect(two.hits).toEqual([[0, 6], [STATE_SEARCH.snippet - 3, STATE_SEARCH.snippet]]);
  });

  it('cuts a line into plain and marked parts', () => {
    const [m] = lineMatches('the gateway and the GATEWAY', 'gateway', 10).matches;
    expect(hitParts(m)).toEqual([
      { text: 'the ', hit: false }, { text: 'gateway', hit: true }, { text: ' and the ', hit: false }, { text: 'GATEWAY', hit: true },
    ]);
    expect(hitParts({ line: 1, text: 'abc', hits: [], cutStart: false, cutEnd: false })).toEqual([{ text: 'abc', hit: false }]);
  });
});

describe('one search over many files', () => {
  it('collects the files with a match, in the order given, and counts lines', () => {
    const run = new StateSearchRun('foo');
    expect(run.admit(10)).toBe(true);
    run.add('findings', 'a.md', 'foo\nbar\nFoo\n');
    expect(run.admit(10)).toBe(true);
    run.add('findings', 'b.md', 'nothing');
    expect(run.admit(10)).toBe(true);
    run.add('reports', 'r.md', 'a foo');
    const res = run.result(['findings', 'reports']);
    expect(res).toMatchObject({ query: 'foo', roots: ['findings', 'reports'], total: 3, scanned: 3, truncated: [], skipped: { large: 0, binary: 0, unreadable: 0 } });
    expect(res.files.map((f) => [f.root, f.path, f.matches.length, f.more])).toEqual([['findings', 'a.md', 2, false], ['reports', 'r.md', 1, false]]);
    expect(groupByRoot(res).map((g) => [g.root, g.total, g.files.length])).toEqual([['findings', 2, 1], ['reports', 1, 1]]);
    expect(summaryText(res)).toBe('3 matching lines in 2 files');
    expect(truncationText(res)).toBeNull();
  });

  it('leaves out a file that is too large, and counts what it left out', () => {
    const run = new StateSearchRun('foo', SMALL);
    expect(run.admit(101)).toBe(false);
    expect(run.done).toBe(false);
    expect(run.admit(100)).toBe(true);
    run.add('findings', 'a.md', 'foo');
    run.skip('binary');
    run.skip('unreadable');
    const res = run.result(['findings']);
    expect(res).toMatchObject({ total: 1, scanned: 1, truncated: [], skipped: { large: 1, binary: 1, unreadable: 1 } });
    expect(summaryText(res)).toBe('1 matching line in 1 file');
    expect(truncationText(res)).toBe('3 files were not searched: too large, not text, or unreadable.');
  });

  it('stops after the most files it may read', () => {
    const run = new StateSearchRun('foo', SMALL);
    for (let i = 0; i < 3; i += 1) {
      expect(run.admit(1)).toBe(true);
      run.add('findings', `${i}.md`, 'x');
    }
    expect(run.done).toBe(false);
    expect(run.admit(1)).toBe(false);
    expect(run.done).toBe(true);
    const res = run.result(['findings']);
    expect(res).toMatchObject({ scanned: 3, truncated: ['files'], total: 0 });
    expect(truncationText(res, SMALL)).toContain('first 3 files');
  });

  it('stops after the most text it may read', () => {
    const run = new StateSearchRun('foo', SMALL);
    expect(run.admit(90)).toBe(true);
    run.add('findings', 'a.md', 'x'.repeat(90));
    expect(run.admit(90)).toBe(false);
    expect(run.done).toBe(true);
    expect(run.result([]).truncated).toEqual(['bytes']);
  });

  it('keeps a bounded number of lines of one file and goes on with the next', () => {
    const run = new StateSearchRun('foo', SMALL);
    run.admit(20);
    run.add('findings', 'a.md', 'foo\n'.repeat(4));
    expect(run.done).toBe(false);
    run.admit(4);
    run.add('findings', 'b.md', 'foo\n');
    const res = run.result(['findings']);
    expect(res.files.map((f) => [f.path, f.matches.length, f.more])).toEqual([['a.md', 3, true], ['b.md', 1, false]]);
    expect(res.truncated).toEqual(['perFile']);
    expect(summaryText(res)).toBe('4+ matching lines in 2 files');
    expect(truncationText(res, SMALL)).toContain('first 3 matching lines of a file');
  });

  it('stops at the most matches, and says so only when there was one more', () => {
    const exact = new StateSearchRun('foo', SMALL);
    exact.add('findings', 'a.md', 'foo\nfoo\nfoo');
    exact.add('findings', 'b.md', 'foo\nfoo');
    expect(exact.done).toBe(false);
    exact.add('findings', 'c.md', 'bar');
    expect(exact.result([])).toMatchObject({ total: 5, truncated: [] });

    const over = new StateSearchRun('foo', SMALL);
    over.add('findings', 'a.md', 'foo\nfoo\nfoo');
    over.add('findings', 'b.md', 'foo\nfoo\nfoo');
    expect(over.done).toBe(true);
    const res = over.result([]);
    expect(res).toMatchObject({ total: 5, truncated: ['matches'] });
    expect(res.files[1]).toMatchObject({ path: 'b.md', more: true });
    expect(summaryText(res)).toBe('5+ matching lines in 2 files');
    expect(truncationText(res, SMALL)).toContain('first 5 matching lines');

    const next = new StateSearchRun('foo', SMALL);
    next.add('findings', 'a.md', 'foo\nfoo\nfoo');
    next.add('findings', 'b.md', 'foo\nfoo');
    next.add('findings', 'c.md', 'foo');
    expect(next.result([])).toMatchObject({ total: 5, truncated: ['matches'] });
    expect(next.result([]).files.map((f) => f.path)).toEqual(['a.md', 'b.md']); // a file with no line shown is not listed
  });

  it('names a folder listing that was cut, once', () => {
    const run = new StateSearchRun('foo', SMALL);
    run.cut('listing');
    run.cut('listing');
    expect(run.done).toBe(false);
    expect(run.result([]).truncated).toEqual(['listing']);
    expect(summaryText(run.result([]))).toBe('no matches');
    expect(truncationText(run.result([]))).toContain('more files than the cockpit lists');
  });
});

describe('the search over the state folders of a workload', () => {
  const file = makeProject(dir, TEAM.replace('  reports: ops/reports\n', '  reports: ops/reports\n  diary: ops/diary\n  away: ops/away\n'));
  const root = dirname(file);
  const findings = join(root, 'ops', 'findings');
  const outside = join(dir, 'outside');
  mkdirSync(join(findings, '_filed'));
  mkdirSync(join(findings, '.git'));
  mkdirSync(join(root, 'ops', 'reports'));
  mkdirSync(outside);
  writeFileSync(join(findings, 't1-alpha.md'), 'The Gateway is slow\nsecond line\na gateway again\n');
  writeFileSync(join(findings, '_filed', 't0-old.md'), '# old\n\nthe gateway was fine\n');
  writeFileSync(join(root, 'ops', 'reports', 'summary.md'), 'Gateway summary\n');
  writeFileSync(join(root, 'ops', 'reports', 'other.md'), 'nothing here\n');
  writeFileSync(join(findings, 'image.dat'), Buffer.from([0x67, 0x61, 0x74, 0x65, 0x77, 0x61, 0x79, 0, 1, 2]));
  writeFileSync(join(findings, 'huge.md'), 'gateway\n'.repeat(70_000)); // over the size a file may have
  writeFileSync(join(findings, '.hidden.md'), 'gateway HIDDENVALUE\n');
  writeFileSync(join(findings, '.git', 'config.md'), 'gateway HIDDENVALUE\n');
  writeFileSync(join(outside, 'secret.md'), 'gateway SECRETVALUE\n');
  writeFileSync(join(root, 'workload-notes.md'), 'gateway UNDECLAREDVALUE\n'); // in the workload root, in no state folder
  symlinkSync(join(outside, 'secret.md'), join(findings, 'link.md'));
  symlinkSync(outside, join(findings, 'dirlink'));
  symlinkSync(join(root, 'workload-notes.md'), join(findings, 'inner-link.md'));
  symlinkSync(outside, join(root, 'ops', 'away')); // a declared folder that leads out of the workload root
  const search = (q: unknown, limits = {}) => searchState(loadWorkload(file), q, { ...STATE_SEARCH, ...limits });

  it('finds the text in every declared folder, grouped by folder and file', async () => {
    const res = await search('gateWAY');
    expect(res.roots).toEqual(['findings', 'reports']); // `diary` does not exist yet, `away` is not inside the root
    expect(res.files.map((f) => `${f.root}/${f.path}`).sort()).toEqual(['findings/_filed/t0-old.md', 'findings/t1-alpha.md', 'reports/summary.md']);
    const alpha = res.files.find((f) => f.path === 't1-alpha.md');
    expect(alpha?.matches).toEqual([
      { line: 1, text: 'The Gateway is slow', hits: [[4, 11]], cutStart: false, cutEnd: false },
      { line: 3, text: 'a gateway again', hits: [[2, 9]], cutStart: false, cutEnd: false },
    ]);
    expect(res).toMatchObject({ query: 'gateWAY', total: 4, scanned: 4, truncated: [], skipped: { large: 1, binary: 1, unreadable: 0 } });
  });

  it('reads no hidden file, follows no link and leaves the declared folders nowhere', async () => {
    const text = JSON.stringify(await search('gateway'));
    for (const word of ['HIDDENVALUE', 'SECRETVALUE', 'UNDECLAREDVALUE', 'link.md', 'dirlink', 'away']) expect(text).not.toContain(word);
    for (const q of ['hiddenvalue', 'secretvalue', 'undeclaredvalue']) expect(await search(q)).toMatchObject({ total: 0, files: [] });
  });

  it('refuses what cannot be searched for', async () => {
    for (const q of [undefined, '', ' a ', 'x'.repeat(STATE_SEARCH.queryMax + 1), 'two\nlines', ['gateway', 'gateway'], { q: 'gateway' }]) {
      const err = await search(q).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(FileError);
      expect((err as InstanceType<typeof FileError>).status).toBe(400);
    }
  });

  it('holds every limit and names the one that cut the result', async () => {
    expect(await search('gateway', { matches: 2 })).toMatchObject({ total: 2, truncated: ['matches'] });
    expect(await search('gateway', { perFile: 1 })).toMatchObject({ total: 3, truncated: ['perFile'] });
    const files = await search('gateway', { files: 2 });
    expect(files).toMatchObject({ scanned: 2, truncated: ['files'] });
    expect(await search('gateway', { totalBytes: 60 })).toMatchObject({ truncated: ['bytes'] });
    const small = await search('gateway', { fileBytes: 20 });
    expect(small.files.map((f) => f.path)).toEqual(['summary.md']);
    expect(small.skipped.large).toBe(3); // image.dat is small, and counted when it is read: not text
    expect(small.skipped.binary).toBe(1);
  });
});
