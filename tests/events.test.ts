import { appendFileSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { foldBoardText, initRow } from '../shared/src/boardops.js';

const dir = mkdtempSync(join(tmpdir(), 'solwrk-events-'));
process.env.SOLWRK_STATE_DIR = join(dir, 'state');
const { ackEvents, ensureEvents, eventId, eventLine, eventsFile, foldEvents, obligations, readEvents, recordWakes, unread, unreadFor } = await import('../shared/src/events.js');

const INIT = JSON.stringify(initRow('target'));
const row = (id: string, op: string, fields: Record<string, unknown> = {}): string => JSON.stringify({ id, op, ts: '2026-12-01T00:00:01.000Z', actor: 'operator', ...fields });
const claim = (id: string, attempt: number, by: Record<string, unknown> = { by_workload: 'm', by_role: 'mgr' }): string =>
  row(id, 'claim', { attempt, owner: 'n-wrk', owner_workload: 'm', owner_role: 'wrk', instance: 'i1', ...by });
const own = (id: string, op: string, attempt: number, fields: Record<string, unknown> = {}): string => row(id, op, { actor: 'role', actor_workload: 'm', actor_role: 'wrk', attempt, instance: 'i1', ...fields });
const wanted = (...lines: string[]) => obligations(foldBoardText([INIT, ...lines].join('\n')));
const MGR = { workload: 'm', role: 'mgr' };
const WRK = { workload: 'm', role: 'wrk' };

describe('the events a ledger asks for', () => {
  it('tells the claiming manager of a completion and of a failure', () => {
    const got = wanted(row('a', 'create'), row('b', 'create', { target: 'x' }), claim('a', 1), own('a', 'complete', 1, { result: 'r.md' }), claim('b', 1), own('b', 'fail', 1, { error: 'blocked', detail: 'why' }));
    expect(got).toEqual([
      { type: 'completed', to: MGR, src: 'L5', task: 'a', attempt: 1, subject: { workload: 'm', role: 'wrk', name: 'n-wrk', instance: 'i1' }, detail: 'r.md' },
      { type: 'task_failed', to: MGR, src: 'L7', task: 'b', attempt: 1, subject: { workload: 'm', role: 'wrk', name: 'n-wrk', instance: 'i1' }, error: 'blocked', detail: 'why' },
    ]);
  });

  it('tells the operator when a person dispatched the task', () => {
    expect(wanted(row('a', 'create'), claim('a', 1, { by_workload: 'm', by_role: '' }), own('a', 'complete', 1))[0]).toMatchObject({ type: 'completed', to: 'operator' });
  });

  it('asks for recovery when an interrupt blocked the task, and says the role is gone when that was seen', () => {
    const sys = (reason: string): string => row('a', 'interrupt', { actor: 'system', attempt: 1, instance: 'i1', reason });
    expect(wanted(row('a', 'create'), claim('a', 1), sys('restart')).map((e) => [e.type, e.to, e.detail])).toEqual([['recovery_required', MGR, 'restart']]);
    expect(wanted(row('a', 'create'), claim('a', 1), sys('exit_observed')).map((e) => e.type)).toEqual(['role_exited', 'recovery_required']);
    expect(wanted(row('a', 'create', { idempotent: true, max_attempts: 2 }), claim('a', 1), sys('exit_observed')).map((e) => e.type)).toEqual(['role_exited', 'attempt_retired']);
  });

  it('tells the owner that its attempt was taken back, and the manager too when someone else did it', () => {
    const byOperator = wanted(row('a', 'create'), claim('a', 1), row('a', 'release', { attempt: 1 }));
    expect(byOperator.map((e) => [e.type, e.to])).toEqual([['attempt_retired', WRK], ['attempt_retired', MGR]]);
    const byManager = wanted(row('a', 'create'), claim('a', 1), row('a', 'cancel', { actor: 'role', actor_workload: 'm', actor_role: 'mgr', attempt: 1 }));
    expect(byManager.map((e) => [e.type, e.to])).toEqual([['attempt_retired', WRK]]);
    expect(wanted(row('a', 'create'), row('a', 'cancel', { attempt: 0 }))).toEqual([]); // nobody held it
  });

  it('reports an ignored row to the operator, and nothing else for it', () => {
    const got = wanted(row('a', 'create'), claim('a', 1), '{"id":"a","status":"done"}', own('a', 'complete', 7));
    expect(got.map((e) => [e.type, e.to, e.src])).toEqual([['ignored_row', 'operator', 'L4'], ['ignored_row', 'operator', 'L5']]);
    expect(got[1].detail).toBe('line 5 (complete): attempt 7 is not current (current=1)');
  });

  it('asks for the same events with the same ids every time', () => {
    const lines = [row('a', 'create'), claim('a', 1), own('a', 'complete', 1)];
    const ids = (list: ReturnType<typeof wanted>): string[] => list.map((e) => eventId(e.type, e.src, e.to));
    expect(ids(wanted(...lines))).toEqual(ids(wanted(...lines)));
    expect(new Set([eventId('completed', 'L4', MGR), eventId('completed', 'L5', MGR), eventId('completed', 'L4', WRK), eventId('task_failed', 'L4', MGR), eventId('completed', 'L4', 'operator')]).size).toBe(5);
  });
});

describe('the event file', () => {
  const board = join(dir, 'p', 'queue.jsonl');
  const done = { type: 'completed' as const, to: MGR, src: 'L4', task: 'a', attempt: 1 };
  const gone = { type: 'role_exited' as const, to: MGR, src: 'L9', task: 'a', attempt: 1 };

  it('writes an event once, however often it is asked for', () => {
    expect(ensureEvents(board, [done, gone, done])).toHaveLength(2);
    expect(ensureEvents(board, [done, gone])).toEqual([]);
    expect(readFileSync(eventsFile(board), 'utf8').trim().split('\n')).toHaveLength(2);
    expect(eventsFile(board)).toMatch(/state\/events\/[0-9a-f]{16}\.jsonl$/);
  });

  it('keeps an event unread until it is acknowledged, and an acknowledged one stays so', () => {
    const [a, b] = readEvents(board).events;
    expect(unreadFor(readEvents(board), MGR).map((e) => e.id)).toEqual([a.id, b.id]);
    expect(unreadFor(readEvents(board), WRK)).toEqual([]);
    ackEvents(board, [a.id, a.id], 'mgr');
    ackEvents(board, [a.id], 'mgr');
    expect(unread(readEvents(board)).map((e) => e.id)).toEqual([b.id]);
    expect(readFileSync(eventsFile(board), 'utf8').match(/"ack"/g)).toHaveLength(1);
    expect(ensureEvents(board, [done])).toEqual([]); // a late duplicate does not bring it back
    expect(unread(readEvents(board)).map((e) => e.id)).toEqual([b.id]);
  });

  it('counts wake attempts apart from reading', () => {
    const [, b] = readEvents(board).events;
    recordWakes(board, [b.id], false, new Date(1000));
    recordWakes(board, [b.id], true, new Date(5000));
    const fold = readEvents(board);
    expect(fold.wakes.get(b.id)).toEqual({ count: 2, last: 5000 });
    expect(unread(fold).map((e) => e.id)).toEqual([b.id]);
  });

  it('reads past a line that was cut off, and never glues a record to it', () => {
    appendFileSync(eventsFile(board), '{"id":"cut","type":"comp');
    expect(ensureEvents(board, [{ type: 'task_failed', to: MGR, src: 'L12', task: 'b', attempt: 1, error: 'x' }])).toHaveLength(1);
    const fold = foldEvents(readFileSync(eventsFile(board), 'utf8'));
    expect(fold.events.map((e) => e.type)).toEqual(['completed', 'role_exited', 'task_failed']);
  });

  it('puts an event in one line that says what to do', () => {
    const [a] = readEvents(board).events;
    expect(eventLine(a)).toMatch(new RegExp(`^${a.id}  completed\\s+done a attempt 1`));
    expect(eventLine({ id: 'x', ts: '', type: 'recovery_required', to: MGR, src: 's', task: 't7', attempt: 2, detail: 'restart' })).toContain('`wrk reopen t7`');
  });
});
