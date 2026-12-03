import { describe, expect, it } from 'vitest';
import { foldText } from '../shared/src/board.js';
import { foldBoardText, initRow, PROTOCOL_ID } from '../shared/src/boardops.js';

// The transition table of the fenced board (ipcImprovePlan4.md, 2.2), as rows of a ledger.
const INIT = JSON.stringify(initRow('target', new Date('2026-12-01T00:00:00Z')));
const op = (id: string, name: string, fields: Record<string, unknown> = {}): string => JSON.stringify({ id, op: name, ts: '2026-12-01T00:00:01.000Z', actor: 'operator', ...fields });
const create = (id: string, fields: Record<string, unknown> = {}): string => op(id, 'create', { title: id, target: 'alpha', ...fields });
/** A claim by manager `m:mgr` for worker `m:<role>` running as `instance`. */
const claim = (id: string, attempt: number, role = 'wrk', instance = 'i1', fields: Record<string, unknown> = {}): string =>
  op(id, 'claim', { actor: 'role', actor_workload: 'm', actor_role: 'mgr', attempt, owner: `n-${role}`, owner_workload: 'm', owner_role: role, instance, by_workload: 'm', by_role: 'mgr', ...fields });
/** An operation by the worker itself. */
const own = (id: string, name: string, attempt: number, role = 'wrk', instance = 'i1', fields: Record<string, unknown> = {}): string =>
  op(id, name, { actor: 'role', actor_workload: 'm', actor_role: role, attempt, instance, ...fields });
const sys = (id: string, attempt: number, instance = 'i1', reason = 'exit_observed'): string => op(id, 'interrupt', { actor: 'system', attempt, instance, reason });

const fold = (...lines: string[]) => foldBoardText([INIT, ...lines].join('\n'));
const task = (f: ReturnType<typeof fold>, id: string) => f.rows.find((r) => r.id === id)!;
const reasons = (f: ReturnType<typeof fold>): string[] => f.ignored.map((r) => `${r.line}:${r.reason}`);

describe('a ledger without an init row', () => {
  it('folds as before', () => {
    const text = '{"id":"t1","status":"open"}\n{"id":"t1","status":"done","owner":"x"}\nnot json\n';
    const f = foldBoardText(text);
    expect(f.fenced).toBe(false);
    expect(f.rows).toEqual(foldText(text).rows);
    expect(f).toMatchObject({ malformed: 1, skipped: [3], ignored: [], ops: [] });
  });
});

describe('the baseline of a fenced ledger', () => {
  it('keeps the legacy tasks at attempt 0, and shows a legacy claim as blocked', () => {
    const f = foldBoardText(['{"id":"a","status":"open","title":"A"}', '{"id":"b","status":"claimed","owner":"old"}', '{"id":"c","status":"done","result":"r.md"}', '{"id":"d","status":"parked"}', INIT].join('\n'));
    expect(f.fenced).toBe(true);
    expect(f.frontField).toBe('target');
    expect(f.rows.map((r) => [r.id, r.status, r.attempt])).toEqual([['a', 'open', 0], ['b', 'blocked', 0], ['c', 'done', 0], ['d', 'parked', 0]]);
    expect(task(f, 'b').error).toMatch(/claimed before/);
    expect(f.rows.some((r) => r.id === PROTOCOL_ID)).toBe(false);
  });

  it('opens a custom status only through reopen', () => {
    const base = ['{"id":"d","status":"parked"}', INIT];
    expect(foldBoardText([...base, claim('d', 1)].join('\n')).ignored[0].reason).toMatch(/parked, not open/);
    expect(foldBoardText([...base, op('d', 'reopen', { attempt: 0 }), claim('d', 1)].join('\n')).rows[0]).toMatchObject({ status: 'claimed', attempt: 1 });
  });

  it('takes a second init row for a row that changes nothing', () => {
    const f = fold(create('t1'), INIT);
    expect(reasons(f)).toEqual(['3:the protocol row is written once']);
    expect(task(f, 't1').status).toBe('open');
  });
});

describe('create and edit', () => {
  it('creates an open task at attempt 0, once', () => {
    const f = fold(create('t1', { priority: 2 }), create('t1', { title: 'again' }));
    expect(task(f, 't1')).toMatchObject({ status: 'open', attempt: 0, title: 't1', priority: 2, target: 'alpha' });
    expect(reasons(f)).toEqual(['3:the task exists already']);
  });

  it('ignores a create or an edit that carries a lifecycle field, as a whole', () => {
    const f = fold(create('t1'), op('t1', 'edit', { title: 'new', status: 'done' }), create('t2', { owner: 'x' }), op('t1', 'edit', { title: 'better', priority: 1 }));
    expect(task(f, 't1')).toMatchObject({ status: 'open', title: 'better', priority: 1 });
    expect(f.rows).toHaveLength(1);
    expect(reasons(f)).toEqual(['3:edit must not set "status"', '4:create must not set "owner"']);
  });

  it('ignores a row without an op, with an unknown op, without an actor, or for an unknown task', () => {
    const f = fold(create('t1'), '{"id":"t1","status":"done","result":"x.md"}', op('t1', 'finish'), JSON.stringify({ id: 't1', op: 'edit', title: 'x' }), op('nope', 'edit', { title: 'x' }));
    expect(task(f, 't1')).toMatchObject({ status: 'open', title: 't1' });
    expect(task(f, 't1').result).toBeUndefined();
    expect(f.ignored.map((r) => r.reason)).toEqual(['a row on a fenced board needs an op', '"finish" is not an operation', 'the row does not say who wrote it (actor)', 'no such task']);
  });

  it('does not let the front of a claimed task change, and leaves the rest of that row out too', () => {
    const f = fold(create('t1'), claim('t1', 1), op('t1', 'edit', { target: 'beta', title: 'moved' }), op('t1', 'edit', { title: 'renamed' }));
    expect(task(f, 't1')).toMatchObject({ target: 'alpha', title: 'renamed', status: 'claimed' });
    expect(reasons(f)).toEqual(['4:the target of a claimed task cannot change']);
  });
});

describe('claim', () => {
  it('claims an open task with the next attempt and records owner, instance and manager', () => {
    const f = fold(create('t1'), claim('t1', 1));
    expect(task(f, 't1')).toMatchObject({ status: 'claimed', attempt: 1, owner: 'n-wrk', owner_workload: 'm', owner_role: 'wrk', instance: 'i1', claimed_by: 'm:mgr', claimed_ts: '2026-12-01T00:00:01.000Z' });
    expect(f.ops.at(-1)).toMatchObject({ op: 'claim', status: 'claimed', was: 'open', attempt: 1, ownerRole: 'wrk', byRole: 'mgr' });
  });

  it('lets one of two claims of one task win, whoever the second is', () => {
    const f = fold(create('t1'), claim('t1', 1, 'wrk', 'i1'), claim('t1', 1, 'wrk2', 'i2', { by_role: 'mgr2' }), claim('t1', 2, 'wrk2', 'i2'));
    expect(task(f, 't1')).toMatchObject({ owner_role: 'wrk', attempt: 1 });
    expect(f.ignored.map((r) => r.reason)).toEqual(['the task is claimed, not open', 'the task is claimed, not open']);
  });

  it('takes the same claim again for no change', () => {
    const f = fold(create('t1'), claim('t1', 1), claim('t1', 1));
    expect(f.ignored).toEqual([]);
    expect(f.ops.filter((o) => o.op === 'claim')).toHaveLength(1);
  });

  it('refuses a wrong attempt number, a missing instance and a missing dispatcher', () => {
    const f = fold(create('t1'), claim('t1', 2), claim('t1', 0), claim('t1', 1, 'wrk', ''), claim('t1', 1, 'wrk', 'i1', { by_workload: '' }), op('t1', 'claim', { attempt: 'one' }));
    expect(task(f, 't1').status).toBe('open');
    expect(f.ignored.map((r) => r.reason)).toEqual([
      'attempt 2 is not the next one (1)', 'attempt 0 is not the next one (1)', 'the claim names no owner instance', 'the claim does not say who dispatched it', 'the row names no attempt']);
  });

  it('keeps one claimed task per front and one per owner', () => {
    const f = fold(create('a'), create('b'), create('c', { target: 'beta' }), create('d', { target: '' }),
      claim('a', 1, 'w1', 'i1'), claim('b', 1, 'w2', 'i2'), claim('c', 1, 'w1', 'i1'), claim('c', 1, 'w2', 'i2'), claim('d', 1, 'w2', 'i2'));
    expect(f.rows.map((r) => r.status)).toEqual(['claimed', 'open', 'claimed', 'open']);
    expect(f.ignored.map((r) => r.reason)).toEqual(['target alpha is busy with a', 'n-w1 is busy with a', 'n-w2 is busy with c']);
  });

  it('waits for dependencies, and a dependency counts only when the board says done', () => {
    const lines = [create('a'), create('b', { target: 'beta', depends_on: ['a'] }), claim('b', 1, 'w2', 'i2')];
    expect(fold(...lines).ignored[0].reason).toBe('it depends on a, which is not done');
    const f = fold(...lines, claim('a', 1), '{"id":"a","status":"done"}', claim('b', 1, 'w2', 'i2'), own('a', 'complete', 1), claim('b', 1, 'w2', 'i2'));
    expect(task(f, 'b')).toMatchObject({ status: 'claimed', owner_role: 'w2' });
    expect(f.ignored).toHaveLength(3); // the early claim, the hand-made done, the claim that trusted it
  });
});

describe('complete and fail', () => {
  const base = [create('t1'), claim('t1', 1)];

  it('completes the claim it was given, with the result', () => {
    const f = fold(...base, own('t1', 'complete', 1, 'wrk', 'i1', { result: 'findings/t1.md' }));
    expect(task(f, 't1')).toMatchObject({ status: 'done', attempt: 1, result: 'findings/t1.md', owner: 'n-wrk' });
    expect(f.ops.at(-1)).toMatchObject({ op: 'complete', status: 'done', result: 'findings/t1.md', byWorkload: 'm', byRole: 'mgr' });
  });

  it('takes the same completion twice for one, and a different one for stale', () => {
    const f = fold(...base, own('t1', 'complete', 1, 'wrk', 'i1', { result: 'a.md' }), own('t1', 'complete', 1, 'wrk', 'i1', { result: 'a.md' }), own('t1', 'complete', 1, 'wrk', 'i1', { result: 'b.md' }));
    expect(task(f, 't1').result).toBe('a.md');
    expect(f.ops.filter((o) => o.op === 'complete')).toHaveLength(1);
    expect(f.ignored.map((r) => r.reason)).toEqual(['the task is done, not claimed']);
  });

  it('refuses another role, another instance, and whoever is not a role', () => {
    const f = fold(...base, own('t1', 'complete', 1, 'other'), own('t1', 'complete', 1, 'wrk', 'i0'), op('t1', 'complete', { attempt: 1, instance: 'i1' }), op('t1', 'complete', { actor: 'system', attempt: 1, instance: 'i1' }));
    expect(task(f, 't1').status).toBe('claimed');
    expect(f.ignored.map((r) => r.reason)).toEqual(['the task is owned by n-wrk', 'the owner was restarted since the claim: this is an older instance', 'only the owner can complete a task', 'only the owner can complete a task']);
  });

  it('refuses an old attempt on the same warm instance', () => {
    // t1 was given out, taken back, and given to the same worker (same instance) again.
    const f = fold(...base, op('t1', 'release', { attempt: 1 }), claim('t1', 2), own('t1', 'complete', 1, 'wrk', 'i1', { result: 'late.md' }));
    expect(task(f, 't1')).toMatchObject({ status: 'claimed', attempt: 2 });
    expect(task(f, 't1').result).toBeUndefined();
    expect(f.ignored.map((r) => r.reason)).toEqual(['attempt 1 is not current (current=2)']);
  });

  it('refuses the old instance after a restart and a new claim', () => {
    const f = fold(...base, sys('t1', 1, 'i1', 'restart'), op('t1', 'reopen', { attempt: 1 }), claim('t1', 2, 'wrk', 'i2'), own('t1', 'complete', 2, 'wrk', 'i1'), own('t1', 'complete', 1, 'wrk', 'i1'));
    expect(task(f, 't1')).toMatchObject({ status: 'claimed', attempt: 2, instance: 'i2' });
    expect(f.ignored).toHaveLength(2);
  });

  it('blocks a task the owner cannot finish, and wants an error', () => {
    const f = fold(...base, own('t1', 'fail', 1), own('t1', 'fail', 1, 'wrk', 'i1', { error: 'blocked', detail: 'no input' }), own('t1', 'fail', 1, 'wrk', 'i1', { error: 'blocked', detail: 'no input' }));
    expect(task(f, 't1')).toMatchObject({ status: 'blocked', error: 'blocked: no input', attempt: 1 });
    expect(f.ignored.map((r) => r.reason)).toEqual(['fail names no error']);
    expect(f.ops.at(-1)).toMatchObject({ op: 'fail', error: 'blocked', detail: 'no input' });
  });
});

describe('interrupt', () => {
  it('blocks the task when retry is not allowed, which is the default', () => {
    const f = fold(create('t1'), claim('t1', 1), sys('t1', 1));
    expect(task(f, 't1')).toMatchObject({ status: 'blocked', error: 'interrupted: exit_observed', attempt: 1 });
    expect(f.ops.at(-1)).toMatchObject({ op: 'interrupt', status: 'blocked', reason: 'exit_observed' });
  });

  it('opens it again while the policy of the claim allows another attempt', () => {
    const lines = [create('t1', { idempotent: true, max_attempts: 2 }), claim('t1', 1), sys('t1', 1)];
    const first = fold(...lines);
    expect(task(first, 't1')).toMatchObject({ status: 'open', attempt: 1 });
    expect(task(first, 't1').owner).toBeUndefined();
    const second = fold(...lines, claim('t1', 2, 'wrk', 'i2'), sys('t1', 2, 'i2'));
    expect(task(second, 't1')).toMatchObject({ status: 'blocked', attempt: 2 }); // the budget is spent
  });

  it('uses the policy as it was at the claim, not a later edit', () => {
    const f = fold(create('t1'), claim('t1', 1), op('t1', 'edit', { idempotent: true, max_attempts: 5 }), sys('t1', 1));
    expect(task(f, 't1').status).toBe('blocked');
    expect(fold(create('t1', { idempotent: true }), claim('t1', 1), sys('t1', 1)).rows[0].status).toBe('blocked'); // idempotent without a budget
  });

  it('acts only on the claim it saw: another attempt or instance changes nothing', () => {
    const f = fold(create('t1'), claim('t1', 1), op('t1', 'release', { attempt: 1 }), claim('t1', 2, 'wrk', 'i2'), sys('t1', 1, 'i1'), sys('t1', 2, 'i1'), own('t1', 'interrupt', 2, 'wrk', 'i2'));
    expect(task(f, 't1')).toMatchObject({ status: 'claimed', attempt: 2, instance: 'i2' });
    expect(f.ignored.map((r) => r.reason)).toEqual(['attempt 1 is not current (current=2)', 'the claim belongs to another instance', 'a role cannot interrupt a claim; use release']);
  });

  it('is one transition when it is written twice', () => {
    const f = fold(create('t1'), claim('t1', 1), sys('t1', 1), sys('t1', 1));
    expect(f.ignored).toEqual([]);
    expect(f.ops.filter((o) => o.op === 'interrupt')).toHaveLength(1);
  });
});

describe('release, cancel and reopen', () => {
  it('gives a claim back: open, the attempt number is kept and never used again', () => {
    const f = fold(create('t1'), claim('t1', 1), op('t1', 'release', { attempt: 1, why: 'wrong worker' }), op('t1', 'release', { attempt: 1 }), claim('t1', 1), claim('t1', 2));
    expect(task(f, 't1')).toMatchObject({ status: 'claimed', attempt: 2 });
    expect(f.ignored.map((r) => r.reason)).toEqual(['attempt 1 is not the next one (2)']);
    expect(f.ops.filter((o) => o.op === 'release')).toHaveLength(1);
  });

  it('releases only a claim, and only the current one', () => {
    const f = fold(create('t1'), op('t1', 'release', { attempt: 0 }), claim('t1', 1), op('t1', 'release', { attempt: 0 }), op('t1', 'release', { attempt: 1, instance: 'i9' }), own('t1', 'fail', 1, 'wrk', 'i1', { error: 'x' }), op('t1', 'release', { attempt: 1 }));
    expect(task(f, 't1').status).toBe('blocked');
    expect(f.ignored.map((r) => r.reason)).toEqual(['the task is open, not claimed', 'attempt 0 is not current (current=1)', 'the claim belongs to another instance', 'the task is blocked, not claimed']);
  });

  it('drops an open, claimed or blocked task, and not a done one', () => {
    expect(fold(create('t1'), op('t1', 'cancel', { attempt: 0 })).rows[0].status).toBe('dropped');
    expect(fold(create('t1'), claim('t1', 1), op('t1', 'cancel', { attempt: 1 }), op('t1', 'cancel', { attempt: 1 })).rows[0].status).toBe('dropped');
    const stale = fold(create('t1'), claim('t1', 1), op('t1', 'cancel', { attempt: 0 }));
    expect(stale.rows[0].status).toBe('claimed');
    expect(stale.ignored[0].reason).toBe('attempt 0 is not current (current=1)');
    const done = fold(create('t1'), claim('t1', 1), own('t1', 'complete', 1), op('t1', 'cancel', { attempt: 1 }));
    expect(done.rows[0].status).toBe('done');
    expect(done.ignored[0].reason).toBe('a task that is done cannot be cancelled');
  });

  it('opens a done, blocked or dropped task again and clears its result', () => {
    const f = fold(create('t1'), claim('t1', 1), own('t1', 'complete', 1, 'wrk', 'i1', { result: 'r.md' }), op('t1', 'reopen', { attempt: 1 }), op('t1', 'reopen', { attempt: 1 }));
    expect(task(f, 't1')).toMatchObject({ status: 'open', attempt: 1 });
    expect(task(f, 't1').result).toBeUndefined();
    expect(task(f, 't1').owner).toBeUndefined();
    expect(f.ignored).toEqual([]);
    const no = fold(create('t1'), op('t1', 'reopen', { attempt: 0 }), claim('t1', 1), op('t1', 'reopen', { attempt: 1 }), own('t1', 'complete', 1), op('t1', 'reopen', { attempt: 0 }));
    expect(no.ignored.map((r) => r.reason)).toEqual(['the task is open', 'the task is claimed', 'attempt 0 is not current (current=1)']);
  });

  it('takes a completion after a reopen for stale', () => {
    const f = fold(create('t1'), claim('t1', 1), own('t1', 'complete', 1, 'wrk', 'i1', { result: 'r.md' }), op('t1', 'reopen', { attempt: 1 }), own('t1', 'complete', 1, 'wrk', 'i1', { result: 'r.md' }));
    expect(task(f, 't1').status).toBe('open');
    expect(f.ignored.map((r) => r.reason)).toEqual(['the task is open, not claimed']);
  });
});

describe('the fold as a whole', () => {
  it('gives two readers of one ledger the same state, and keeps malformed lines apart from ignored rows', () => {
    const text = [INIT, create('t1'), '{broken', claim('t1', 1), '{"id":"t1","status":"done"}', own('t1', 'complete', 1, 'wrk', 'i1', { result: 'r.md' })].join('\n') + '\n';
    const a = foldBoardText(text);
    const b = foldBoardText(text);
    expect(a.rows).toEqual(b.rows);
    expect(a).toMatchObject({ malformed: 1, skipped: [3], lines: 6, fenced: true });
    expect(a.ignored).toEqual([{ line: 5, id: 't1', op: '', reason: 'a row on a fenced board needs an op' }]);
    expect(a.ops.map((o) => `${o.line}:${o.op}`)).toEqual(['2:create', '4:claim', '6:complete']);
  });

  it('never moves an attempt number backward', () => {
    const f = fold(create('t1', { idempotent: true, max_attempts: 9 }), claim('t1', 1), sys('t1', 1), claim('t1', 2), op('t1', 'release', { attempt: 2 }), claim('t1', 3), own('t1', 'fail', 3, 'wrk', 'i1', { error: 'x' }), op('t1', 'reopen', { attempt: 3 }), claim('t1', 4));
    expect(f.ignored).toEqual([]);
    expect(f.ops.filter((o) => o.op === 'claim').map((o) => o.attempt)).toEqual([1, 2, 3, 4]);
  });
});
