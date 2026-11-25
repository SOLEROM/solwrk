import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { appendRow, checkRow, deepMerge, foldFile, foldText, nextTask, rowFromPairs, sortForStatus } from '../shared/src/board.js';
import { REPO } from './helpers.js';

const RULES = { fields: ['id', 'status', 'ts', 'title'], statusEnum: ['open', 'done'], frontField: 'target', columns: [] };

describe('board fold', () => {
  it('merges rows of one id, later values winning, nested objects merged', () => {
    const { rows } = foldText([
      '{"id":"t1","title":"a","status":"open","meta":{"x":1,"y":1}}',
      '{"id":"t1","status":"done","meta":{"y":2}}',
    ].join('\n'));
    expect(rows).toEqual([{ id: 't1', title: 'a', status: 'done', meta: { x: 1, y: 2 } }]);
    expect(deepMerge({ a: [1] }, { a: [2] })).toEqual({ a: [2] });
  });

  it('skips and counts malformed rows instead of failing', () => {
    const fold = foldText('{"id":"t1"}\nnot json\n{"no":"id"}\n[1]\n\n{"id":"t2"}\n');
    expect(fold.rows.map((r) => r.id)).toEqual(['t1', 't2']);
    expect(fold.malformed).toBe(3);
  });

  it('picks the top open task whose dependencies are done, per front', () => {
    const rows = foldText([
      '{"id":"a","status":"open","priority":2,"target":"x"}',
      '{"id":"b","status":"open","priority":1,"target":"y","depends_on":["c"]}',
      '{"id":"c","status":"claimed","priority":1,"target":"y"}',
      '{"id":"d","status":"open","target":"y"}',
    ].join('\n')).rows;
    expect(nextTask(rows)?.id).toBe('a');
    expect(nextTask(rows, 'target', 'y')?.id).toBe('d');
    const after = foldText(JSON.stringify(rows[0]) + '\n' + JSON.stringify(rows[1]) + '\n{"id":"c","status":"done"}').rows;
    expect(nextTask(after)?.id).toBe('b');
    expect(nextTask(rows, 'target', 'nowhere')).toBeNull();
    expect(sortForStatus(rows).map((r) => r.id)).toEqual(['c', 'b', 'a', 'd']);
  });

  it('parses key=value pairs like the reference and enforces the status list', () => {
    const row = rowFromPairs('t9', ['priority=3', 'depends_on=["t1"]', 'title=plain text', 'flag=false', 'why=a=b']);
    expect(row).toMatchObject({ id: 't9', priority: 3, depends_on: ['t1'], title: 'plain text', flag: 'false', why: 'a=b' });
    expect(checkRow(rowFromPairs('t9', ['status=nope']), RULES).errors).toHaveLength(1);
    expect(checkRow(rowFromPairs('t9', ['status=open', 'colour=red']), RULES)).toMatchObject({ errors: [], warnings: [expect.stringContaining('colour')] });
    expect(() => rowFromPairs('t9', ['novalue'])).toThrow();
  });

  it('appends whole lines under a lock', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'solwrk-board-')), 'deep', 'q.jsonl');
    for (let i = 0; i < 20; i++) appendRow(file, { id: `t${i % 4}`, n: i });
    expect(readFileSync(file, 'utf8').trim().split('\n')).toHaveLength(20);
    expect(foldFile(file).rows.map((r) => r.n)).toEqual([16, 17, 18, 19]);
  });
});

describe('parity with the reference board.sh', () => {
  const ops = mkdtempSync(join(tmpdir(), 'solwrk-parity-'));
  mkdirSync(join(ops, 'board'), { recursive: true });
  const queue = join(ops, 'board', 'queue.jsonl');
  const ref = (script: string): string =>
    execFileSync('bash', ['-c', `source "${REPO}/reference/demoRef1-ops/lib/board.sh"; ${script}`], {
      encoding: 'utf8', env: { ...process.env, DEMOREF1_OPS: ops },
    });

  it('folds a ledger written by the reference exactly as the reference does', () => {
    ref(`task t001 title="Map routes" target=gateway status=open priority=2 'depends_on=[]'
         task t002 title="Trace record" target=ingest status=open priority=1
         task t003 title="Storage" target=storage status=open priority=1 'depends_on=["t002"]'
         task t001 status=claimed owner=wrk-gateway why="first"
         task t002 status=done result=ops/findings/t002.md
         task t004 title="No priority" target=ingest status=open`);
    expect(foldFile(queue).rows).toEqual(JSON.parse(ref('fold')));
    for (const front of ['', 'ingest', 'storage', 'gateway']) {
      const mine = nextTask(foldFile(queue).rows, 'target', front);
      const line = mine ? [mine.id, mine.target ?? '-', mine.title ?? ''].join('\t') : '';
      expect(line).toBe(ref(`next ${front}`).trim());
    }
  });

  it('writes rows the reference folds to the same result', () => {
    writeFileSync(queue, '');
    appendRow(queue, rowFromPairs('a1', ['title=one', 'priority=5', 'status=open', 'target=x']));
    appendRow(queue, rowFromPairs('a1', ['status=done', 'tags=["k"]']));
    appendRow(queue, rowFromPairs('a0', ['title=zero', 'status=open']));
    expect(JSON.parse(ref('fold'))).toEqual(foldFile(queue).rows);
  });
});
