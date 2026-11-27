import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Row } from '../shared/src/board.js';
import { annotateFindings, taskOf } from '../shared/src/findings.js';
import type { FileEntry } from '../shared/src/protocol.js';
import { isolate, makeProject, TEAM } from './helpers.js';

const { dir } = isolate('findings');
const { filesView } = await import('../backend/src/files.js');
const { loadWorkload } = await import('../shared/src/spec.js');

const entry = (path: string): FileEntry => ({ path, size: 1, mtime: 1, author: null, filed: null });
const rows: Row[] = [
  { id: 't1', owner: 'wrk-alpha', status: 'done', result: 'ops/findings/t1-gateway.md' },
  { id: 't10', owner: 'wrk-beta', status: 'claimed' },
  { id: 't2', status: 'open' },
  { id: 't3', owner: 'wrk-beta', status: 'done', result: 'ops/findings/odd-name.md' },
];

describe('who wrote a finding', () => {
  it('finds the task by the result the board records, else by the id that starts the file name', () => {
    expect(taskOf('odd-name.md', rows)?.id).toBe('t3');
    expect(taskOf('_filed/odd-name.md', rows)?.id).toBe('t3'); // moved by the scribe: still the same file name
    expect(taskOf('t1-gateway.md', rows)?.id).toBe('t1');
    expect(taskOf('t10-latency.md', rows)?.id).toBe('t10'); // not t1
    expect(taskOf('t10.md', rows)?.id).toBe('t10');
    expect(taskOf('sub/t2_notes.md', rows)?.id).toBe('t2');
    expect(taskOf('t100-x.md', rows)).toBeNull();
    expect(taskOf('README.md', rows)).toBeNull();
  });

  it('names the owner of that task, and nobody when the board does not say', () => {
    const out = annotateFindings(['README.md', 't1-gateway.md', 't10-latency.md', 't2-open.md'].map(entry), rows, false);
    expect(out.map((f) => [f.path, f.author, f.filed])).toEqual([
      ['README.md', null, null], ['t1-gateway.md', 'wrk-alpha', null], ['t10-latency.md', 'wrk-beta', null], ['t2-open.md', null, null],
    ]);
  });

  it('with a scribe, tells filed from not yet filed and lists the unfiled first', () => {
    const out = annotateFindings(['_filed/t1-gateway.md', '_filedx.md', 't10-latency.md'].map(entry), rows, true);
    expect(out.map((f) => [f.path, f.author, f.filed])).toEqual([
      ['_filedx.md', null, false], ['t10-latency.md', 'wrk-beta', false], ['_filed/t1-gateway.md', 'wrk-alpha', true],
    ]);
  });
});

describe('the files of a workload, as the files panel gets them', () => {
  const file = makeProject(dir, TEAM.replace('roles:\n', 'roles:\n  - { id: scribe, prompt: "builtin:scribe" }\n'));
  const root = dirname(file);
  const findings = join(root, 'ops', 'findings');
  mkdirSync(join(root, 'ops', 'reports'));
  writeFileSync(join(findings, 't1-alpha.md'), '# one\n');
  writeFileSync(join(findings, 't2-beta.md'), '# two\n');
  writeFileSync(join(root, 'ops', 'reports', 't1-run.md'), '# run\n');
  writeFileSync(join(root, 'ops', 'board', 'queue.jsonl'),
    '{"id":"t1","status":"claimed","owner":"wrk-alpha"}\nnot json\n{"id":"t1","status":"done","result":"ops/findings/t1-alpha.md"}\n');
  const view = async (key: string, yaml?: string): Promise<[string, string | null, boolean | null][]> => {
    if (yaml !== undefined) writeFileSync(file, yaml);
    return (await filesView(loadWorkload(file), key)).map((f) => [f.path, f.author, f.filed]);
  };

  it('marks findings only, and follows a finding into _filed/', async () => {
    expect(await view('findings')).toEqual([['t1-alpha.md', 'wrk-alpha', false], ['t2-beta.md', null, false]]);
    expect(await view('reports')).toEqual([['t1-run.md', null, null]]); // a report is not a finding
    mkdirSync(join(findings, '_filed'));
    renameSync(join(findings, 't1-alpha.md'), join(findings, '_filed', 't1-alpha.md'));
    expect(await view('findings')).toEqual([['t2-beta.md', null, false], ['_filed/t1-alpha.md', 'wrk-alpha', true]]);
  });

  it('asks nothing about filing in a workload without a scribe, or without a board', async () => {
    expect(await view('findings', TEAM)).toEqual([['_filed/t1-alpha.md', 'wrk-alpha', null], ['t2-beta.md', null, null]]);
    expect(await view('findings', TEAM.replace(/board:\n  file: .*\n/, ''))).toEqual([['_filed/t1-alpha.md', null, null], ['t2-beta.md', null, null]]);
  });
});
