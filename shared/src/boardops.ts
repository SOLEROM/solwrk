// The fenced board: the ledger read as a log of operations, each checked against the state
// the rows before it left. Pure: the fold reads ledger text and nothing else. No tmux,
// no clock, no environment, no other file. What a command must know about the running team
// (is the owner up, which instance is it) it finds out before it appends, and writes into
// the row (runner/src/fenced.ts).
//
//   create ──────────────────────────────> open
//   open ───── claim (attempt + 1) ──────> claimed
//   claimed ── complete ─────────────────> done
//   claimed ── fail ─────────────────────> blocked
//   claimed ── interrupt, retry allowed ─> open
//   claimed ── interrupt, no retry ──────> blocked
//   claimed ── release ──────────────────> open
//   open | claimed | blocked ── cancel ──> dropped
//   done | blocked | dropped ── reopen ──> open
//
// A ledger is fenced from its `init` row on. Rows before it are folded the old way (deep
// merge, later rows win) and are the baseline. After it every row needs an `op`, and a row
// that is not legal changes nothing at all: it stays in the file and is reported with its
// line and the reason (`ignored`). That holds for rows `wrk` wrote and for rows appended
// by any other means.
import { existsSync, readFileSync } from 'node:fs';
import { deepMerge, type Fold, type Row } from './board.js';

/** The id of the protocol row. No task may use it. */
export const PROTOCOL_ID = '_wrk';
export const PROTOCOL_VERSION = 1;

export const OPS = ['create', 'edit', 'claim', 'complete', 'fail', 'interrupt', 'release', 'cancel', 'reopen'] as const;
export type Op = (typeof OPS)[number];

/** Fields only an operation sets. A `create` or `edit` row that carries one is ignored as a whole. */
export const LIFECYCLE_FIELDS = [
  'status', 'attempt', 'owner', 'owner_workload', 'owner_role', 'instance',
  'claimed_by', 'by_workload', 'by_role', 'claimed_ts', 'result', 'error',
];
/** Fields of a row that say who wrote it and what it is, not what the task is. */
const META_FIELDS = ['id', 'op', 'ts', 'v', 'actor', 'actor_workload', 'actor_role', 'actor_instance', 'reason', 'detail', 'front_field'];

/** Who wrote a row: a role of a workload, the person at a shell, or the runner itself (reconcile, restart). */
export type Actor = 'role' | 'operator' | 'system';

export interface Ignored { line: number; id: string; op: string; reason: string }

/** An operation the fold accepted, with what the events need to know about it. */
export interface AcceptedOp {
  line: number;
  id: string;
  op: Op;
  attempt: number;
  /** The task's status after the operation. */
  status: string;
  /** The status before it. */
  was: string;
  actor: Actor;
  actorWorkload: string;
  actorRole: string;
  /** The claim the operation acted on (for `claim`: the one it made). Empty strings when there was none. */
  owner: string;
  ownerWorkload: string;
  ownerRole: string;
  instance: string;
  byWorkload: string;
  byRole: string;
  result: string;
  error: string;
  detail: string;
  reason: string;
}

export interface FencedFold extends Fold {
  /** True from the `init` row on. False: a legacy ledger, folded the old way. */
  fenced: boolean;
  /** The front field the ledger was initialized with. */
  frontField: string;
  ignored: Ignored[];
  ops: AcceptedOp[];
}

interface Meta {
  /** The retry policy as it was when the task was claimed. */
  idempotent: boolean;
  maxAttempts: number;
  /** The last accepted transition: a repeat of it is a no-op, not an error. */
  last: { op: Op; attempt: number; key: string } | null;
}

export interface BoardState {
  frontField: string;
  tasks: Map<string, Row>;
  meta: Map<string, Meta>;
}

export type Applied =
  | { kind: 'applied'; op: AcceptedOp }
  | { kind: 'noop' }
  | { kind: 'ignored'; reason: string };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const attemptOf = (task: Row): number => (typeof task.attempt === 'number' ? task.attempt : 0);
const no = (reason: string): Applied => ({ kind: 'ignored', reason });

const CLAIM_FIELDS = ['owner', 'owner_workload', 'owner_role', 'instance', 'claimed_by', 'by_workload', 'by_role', 'claimed_ts'];

function metaOf(state: BoardState, id: string): Meta {
  let meta = state.meta.get(id);
  if (!meta) state.meta.set(id, (meta = { idempotent: false, maxAttempts: 1, last: null }));
  return meta;
}

function descriptive(row: Row): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) if (!META_FIELDS.includes(key)) out[key] = value;
  return out;
}

function actorOf(row: Row): Actor | null {
  return row.actor === 'role' || row.actor === 'operator' || row.actor === 'system' ? row.actor : null;
}

/** The claimed task, other than `id`, that keeps `test` busy; null when there is none. */
function busy(state: BoardState, id: string, test: (task: Row) => boolean): Row | null {
  for (const task of state.tasks.values()) if (task.id !== id && task.status === 'claimed' && test(task)) return task;
  return null;
}

/**
 * Apply one row after `init` to the state. The state changes only when the answer is
 * `applied`. The same function decides for the fold and for a command that is about to
 * append: a command appends only what this accepts.
 */
export function applyRow(state: BoardState, row: Row, line: number): Applied {
  if (row.id === PROTOCOL_ID) return no('the protocol row is written once');
  const op = str(row.op) as Op;
  if (!OPS.includes(op)) return no(row.op === undefined ? 'a row on a fenced board needs an op' : `"${String(row.op)}" is not an operation`);
  const actor = actorOf(row);
  if (!actor) return no('the row does not say who wrote it (actor)');
  const task = state.tasks.get(row.id);
  if (op === 'create') {
    if (task) return no('the task exists already');
    const bad = Object.keys(row).find((key) => LIFECYCLE_FIELDS.includes(key));
    if (bad) return no(`create must not set "${bad}"`);
    state.tasks.set(row.id, { ...descriptive(row), id: row.id, ...(row.ts !== undefined ? { ts: row.ts } : {}), status: 'open', attempt: 0 } as Row);
    return accepted(state, row, line, op, actor, { was: '', attempt: 0 });
  }
  if (!task) return no('no such task');
  const meta = metaOf(state, row.id);
  const was = str(task.status);
  const high = attemptOf(task);
  if (op === 'edit') {
    const bad = Object.keys(row).find((key) => LIFECYCLE_FIELDS.includes(key));
    if (bad) return no(`edit must not set "${bad}"`);
    const fields = descriptive(row);
    if (was === 'claimed' && state.frontField in fields && fields[state.frontField] !== task[state.frontField]) {
      return no(`the ${state.frontField} of a claimed task cannot change`);
    }
    state.tasks.set(row.id, { ...deepMerge(task, fields), ...(row.ts !== undefined ? { ts: row.ts } : {}) } as Row);
    return accepted(state, row, line, op, actor, { was, attempt: high });
  }

  const attempt = row.attempt;
  if (typeof attempt !== 'number' || !Number.isInteger(attempt)) return no('the row names no attempt');
  const instance = str(row.instance);
  const claim = {
    owner: str(task.owner), ownerWorkload: str(task.owner_workload), ownerRole: str(task.owner_role), instance: str(task.instance),
    byWorkload: str(task.by_workload), byRole: str(task.by_role),
  };
  const finish = (status: string, set: Record<string, unknown>, clear: string[], key: string, extra: Partial<AcceptedOp> = {}): Applied => {
    const next: Row = { ...task, ...set, status, ...(row.ts !== undefined ? { ts: row.ts } : {}), ...(typeof row.why === 'string' ? { why: row.why } : {}) };
    for (const field of clear) delete next[field];
    state.tasks.set(row.id, next);
    meta.last = { op, attempt, key };
    return accepted(state, row, line, op, actor, { was, attempt, ...claim, ...extra });
  };
  const repeats = (key: string): boolean => meta.last !== null && meta.last.op === op && meta.last.attempt === attempt && meta.last.key === key;

  switch (op) {
    case 'claim': {
      const owner = { workload: str(row.owner_workload), role: str(row.owner_role), name: str(row.owner) };
      const by = { workload: str(row.by_workload), role: str(row.by_role) };
      const key = `${owner.workload}:${owner.role}:${instance}:${by.workload}:${by.role}`;
      if (was === 'claimed' && repeats(key)) return { kind: 'noop' };
      if (was !== 'open') return no(`the task is ${was || 'without a status'}, not open`);
      if (attempt !== high + 1) return no(`attempt ${attempt} is not the next one (${high + 1})`);
      if (!owner.workload || !owner.role || !instance) return no('the claim names no owner instance');
      if (by.workload === '') return no('the claim does not say who dispatched it');
      const deps = Array.isArray(task.depends_on) ? task.depends_on.map(String) : [];
      const open = deps.find((dep) => state.tasks.get(dep)?.status !== 'done');
      if (open !== undefined) return no(`it depends on ${open}, which is not done`);
      const front = task[state.frontField];
      const onFront = typeof front === 'string' && front !== '' ? busy(state, row.id, (t) => t[state.frontField] === front) : null;
      if (onFront) return no(`${state.frontField} ${String(front)} is busy with ${onFront.id}`);
      const ofOwner = busy(state, row.id, (t) => t.owner_workload === owner.workload && t.owner_role === owner.role);
      if (ofOwner) return no(`${owner.name || owner.role} is busy with ${ofOwner.id}`);
      meta.idempotent = task.idempotent === true;
      meta.maxAttempts = typeof task.max_attempts === 'number' && Number.isInteger(task.max_attempts) && task.max_attempts > 0 ? task.max_attempts : 1;
      return finish('claimed', {
        attempt, owner: owner.name || owner.role, owner_workload: owner.workload, owner_role: owner.role, instance,
        claimed_by: by.role ? `${by.workload}:${by.role}` : 'operator', by_workload: by.workload, by_role: by.role,
        claimed_ts: str(row.ts),
      }, ['result', 'error'], key, { owner: owner.name || owner.role, ownerWorkload: owner.workload, ownerRole: owner.role, instance, byWorkload: by.workload, byRole: by.role });
    }
    case 'complete':
    case 'fail': {
      const result = str(row.result);
      const error = str(row.error);
      const who = `${str(row.actor_workload)}:${str(row.actor_role)}:${instance}`;
      const key = op === 'complete' ? `${who}:${result}` : `${who}:${error}`;
      if (repeats(key) && was === (op === 'complete' ? 'done' : 'blocked')) return { kind: 'noop' };
      if (actor !== 'role') return no(`only the owner can ${op} a task`);
      if (was !== 'claimed') return no(`the task is ${was}, not claimed`);
      if (attempt !== high) return no(`attempt ${attempt} is not current (current=${high})`);
      if (row.actor_workload !== claim.ownerWorkload || row.actor_role !== claim.ownerRole) return no(`the task is owned by ${claim.owner}`);
      if (instance !== claim.instance) return no('the owner was restarted since the claim: this is an older instance');
      if (op === 'fail' && error === '') return no('fail names no error');
      return op === 'complete'
        ? finish('done', result ? { result } : {}, ['error'], key, { result })
        : finish('blocked', { error: str(row.detail) ? `${error}: ${str(row.detail)}` : error }, ['result'], key, { error, detail: str(row.detail) });
    }
    case 'interrupt': {
      const reason = str(row.reason) || 'interrupted';
      if (repeats(reason) && was !== 'claimed') return { kind: 'noop' };
      if (actor === 'role') return no('a role cannot interrupt a claim; use release');
      if (was !== 'claimed') return no(`the task is ${was}, not claimed`);
      if (attempt !== high) return no(`attempt ${attempt} is not current (current=${high})`);
      if (instance !== claim.instance) return no('the claim belongs to another instance');
      return meta.idempotent && attempt < meta.maxAttempts
        ? finish('open', {}, [...CLAIM_FIELDS, 'result', 'error'], reason, { reason })
        : finish('blocked', { error: `interrupted: ${reason}` }, ['result'], reason, { reason, error: `interrupted: ${reason}` });
    }
    case 'release': {
      if (repeats('') && was === 'open') return { kind: 'noop' };
      if (was !== 'claimed') return no(`the task is ${was}, not claimed`);
      if (attempt !== high) return no(`attempt ${attempt} is not current (current=${high})`);
      if (instance !== '' && instance !== claim.instance) return no('the claim belongs to another instance');
      return finish('open', {}, [...CLAIM_FIELDS, 'result', 'error'], '');
    }
    case 'cancel': {
      if (repeats('') && was === 'dropped') return { kind: 'noop' };
      if (!['open', 'claimed', 'blocked'].includes(was)) return no(`a task that is ${was} cannot be cancelled`);
      if (attempt !== high) return no(`attempt ${attempt} is not current (current=${high})`);
      return finish('dropped', {}, [], '');
    }
    case 'reopen': {
      if (repeats('') && was === 'open') return { kind: 'noop' };
      if (was === 'open' || was === 'claimed') return no(`the task is ${was}`);
      if (attempt !== high) return no(`attempt ${attempt} is not current (current=${high})`);
      return finish('open', {}, [...CLAIM_FIELDS, 'result', 'error'], '');
    }
  }
  return no('not an operation');
}

function accepted(state: BoardState, row: Row, line: number, op: Op, actor: Actor, known: Partial<AcceptedOp> & { was: string; attempt: number }): Applied {
  return {
    kind: 'applied',
    op: {
      line, id: row.id, op, status: str(state.tasks.get(row.id)?.status), actor,
      actorWorkload: str(row.actor_workload), actorRole: str(row.actor_role),
      owner: '', ownerWorkload: '', ownerRole: '', instance: '', byWorkload: '', byRole: '', result: '', error: '', detail: '', reason: '',
      ...known,
    },
  };
}

/** The state a legacy ledger leaves, as the baseline of a fenced one. No task of it is claimed: who held it is not known. */
function baseline(legacy: Map<string, Record<string, unknown>>, frontField: string): BoardState {
  const state: BoardState = { frontField, tasks: new Map(), meta: new Map() };
  for (const [id, row] of legacy) {
    if (id === PROTOCOL_ID) continue;
    const task: Row = { ...row, id, attempt: 0 };
    if (task.status === 'claimed') {
      task.status = 'blocked';
      task.error = 'claimed before the board was fenced';
    }
    state.tasks.set(id, task);
  }
  return state;
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** True for the row that fences a ledger. */
export const isInit = (row: Record<string, unknown>): boolean => row.id === PROTOCOL_ID && row.op === 'init' && row.v === PROTOCOL_VERSION;

/** The `init` row of a ledger with this front field. */
export const initRow = (frontField: string, now = new Date()): Row => ({ id: PROTOCOL_ID, op: 'init', v: PROTOCOL_VERSION, ts: now.toISOString(), front_field: frontField });

/**
 * Fold a ledger. Without an `init` row the result is the legacy fold (`fenced: false`).
 * `state` is what `applyRow` goes on from; a command uses it to check a row before it
 * appends.
 */
export function foldBoardText(text: string): FencedFold & { state: BoardState | null } {
  const legacy = new Map<string, Record<string, unknown>>();
  const skipped: number[] = [];
  const ignored: Ignored[] = [];
  const ops: AcceptedOp[] = [];
  let state: BoardState | null = null;
  let lines = 0;
  for (const [index, line] of text.split('\n').entries()) {
    if (line.trim() === '') continue;
    lines++;
    let row: unknown;
    try {
      row = JSON.parse(line);
    } catch {
      skipped.push(index + 1);
      continue;
    }
    if (!isObject(row) || typeof row.id !== 'string' || row.id === '') {
      skipped.push(index + 1);
      continue;
    }
    if (!state) {
      if (isInit(row)) state = baseline(legacy, str(row.front_field) || 'target');
      else legacy.set(row.id, deepMerge(legacy.get(row.id) ?? {}, row));
      continue;
    }
    const res = applyRow(state, row as Row, index + 1);
    if (res.kind === 'applied') ops.push(res.op);
    else if (res.kind === 'ignored') ignored.push({ line: index + 1, id: row.id, op: str(row.op), reason: res.reason });
  }
  const tasks = state ? [...state.tasks.values()] : ([...legacy.values()] as Row[]);
  const rows = tasks.sort((a, b) => cmp(a.id, b.id));
  return { rows, malformed: skipped.length, lines, skipped, fenced: state !== null, frontField: state?.frontField ?? '', ignored, ops, state };
}

/** Fold a ledger file; one that does not exist is an empty legacy ledger. */
export function readBoard(file: string): FencedFold & { state: BoardState | null } {
  return foldBoardText(existsSync(file) ? readFileSync(file, 'utf8') : '');
}
