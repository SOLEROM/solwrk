// The commands of a fenced board: everything that appends an operation to the ledger.
//
//                runtime-aware, before the append
//   workload + who is calling + a good tmux snapshot + the result file
//                                │
//                                v
//   board lock ─> read ledger ─> pure fold ─> applyRow says yes ─> append
//                                                                    │
//                                 fold again ─> events of accepted rows written
//
// What only the running team knows (is the owner up, which instance is it, is the result
// inside the workload) is checked here and written into the row. The fold then decides from
// the ledger alone (shared/src/boardops.ts).
import { existsSync, realpathSync, statSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';
import { appendLine, type Row } from '../../shared/src/board.js';
import { applyRow, initRow, PROTOCOL_ID, readBoard, type Actor, type Applied, type FencedFold } from '../../shared/src/boardops.js';
import { ackEvents, ensureEvents, eventLine, INFO_TYPES, obligations, readEvents, recipientKey, unread, unreadFor, type Recipient, type WrkEvent } from '../../shared/src/events.js';
import { boardLock, withLock } from '../../shared/src/lock.js';
import { loadWorkload, type BoardSpec, type RoleSpec, type Workload } from '../../shared/src/spec.js';
import { paneFor, snapshotPanes, type PaneSnapshot } from '../../shared/src/tmux.js';

/** A command that is refused: nothing was written. `next` says what to do now. */
export class Refusal extends Error {
  constructor(message: string, readonly next = '') {
    super(message);
  }
}

/** Who runs the command: a Claude role in its pane, or a person at a shell. */
export interface Who { actor: Actor; workload: string; role: string; instance: string; name: string }

export function whoAmI(workload: Workload, env: NodeJS.ProcessEnv = process.env): Who {
  const operator: Who = { actor: 'operator', workload: workload.name, role: '', instance: '', name: 'operator' };
  if (!env.WRK_ROLE || !env.WRK_FILE) return operator;
  let own: Workload;
  try {
    own = env.WRK_FILE === workload.file ? workload : loadWorkload(env.WRK_FILE);
  } catch {
    return operator;
  }
  const role = own.roles.find((r) => r.id === env.WRK_ROLE);
  // A shell role is a person's terminal: what is typed there is the operator's.
  if (!role || role.kind !== 'claude') return operator;
  return { actor: 'role', workload: own.name, role: role.id, instance: env.WRK_INSTANCE ?? '', name: role.name };
}

export const recipientOf = (who: Who): Recipient => (who.actor === 'role' ? { workload: who.workload, role: who.role } : 'operator');

const stamp = (who: Who, now = new Date()): Record<string, unknown> => ({
  ts: now.toISOString(), actor: who.actor,
  ...(who.actor === 'role' ? { actor_workload: who.workload, actor_role: who.role, actor_instance: who.instance } : {}),
});

export function needFenced(workload: Workload): BoardSpec {
  if (!workload.board) throw new Refusal(`workload ${workload.name} declares no board`);
  if (!workload.board.fenced) throw new Refusal(`the board of ${workload.name} is not fenced`, 'set `board.fenced: true` in the workload file, or use `wrk task` on a legacy board');
  return workload.board;
}

export interface Done { kind: 'applied' | 'noop'; fold: FencedFold; row: Row; events: WrkEvent[] }

/**
 * Append one operation: under the board's lock, fold, let `make` build the row from the
 * fold, check it, append it, and write the events the ledger now asks for.
 */
export async function appendOp(board: BoardSpec, make: (fold: FencedFold) => Row | Row[]): Promise<Done> {
  return withLock(boardLock(board.file), () => {
    const fold = readBoard(board.file);
    if (!fold.fenced || !fold.state) throw new Refusal('the ledger is not initialized', 'run `wrk board init`');
    const made = make(fold);
    // Several candidates (`claim --next`): the first one the board accepts.
    let row: Row | null = null;
    let res: Applied = { kind: 'ignored', reason: 'nothing to do' };
    for (const one of Array.isArray(made) ? made : [made]) {
      res = applyRow(fold.state, one, 0);
      row = one;
      if (res.kind !== 'ignored') break;
    }
    if (!row || res.kind === 'ignored') throw new Refusal(res.kind === 'ignored' ? res.reason : 'nothing to do');
    if (res.kind === 'applied') appendLine(board.file, row);
    const after = readBoard(board.file);
    return { kind: res.kind, fold: after, row, events: ensureEvents(board.file, obligations(after)) };
  });
}

/** Fence a ledger: write its `init` row. A legacy task that is claimed must be settled first. */
export async function initBoard(board: BoardSpec): Promise<'initialized' | 'already'> {
  return withLock(boardLock(board.file), () => {
    const fold = readBoard(board.file);
    if (fold.fenced) return 'already';
    const claimed = fold.rows.filter((r) => r.status === 'claimed').map((r) => r.id);
    if (claimed.length > 0) {
      throw new Refusal(`${claimed.join(', ')} ${claimed.length === 1 ? 'is' : 'are'} claimed, and a legacy claim does not say which session holds it`,
        `settle ${claimed.length === 1 ? 'it' : 'them'} first (\`wrk task <id> status=open\` or \`status=done\`), then run \`wrk board init\``);
    }
    if (fold.rows.some((r) => r.id === PROTOCOL_ID)) throw new Refusal(`the ledger has a task with the id ${PROTOCOL_ID}, which the protocol row needs`);
    appendLine(board.file, initRow(board.frontField));
    return 'initialized';
  });
}

/** True when the workload file and the ledger agree that the board is fenced. */
export function fencedNow(workload: Workload): boolean {
  return workload.board !== null && workload.board.fenced && readBoard(workload.board.file).fenced;
}

/** `key=value` rows of `wrk task` on a fenced board: a new id is created, a known one edited. */
export async function taskOp(workload: Workload, row: Row, who: Who): Promise<Done> {
  const board = needFenced(workload);
  return appendOp(board, (fold) => {
    const exists = fold.rows.some((r) => r.id === row.id);
    const fields: Row = { ...row };
    if (!exists && fields.status === 'open') delete fields.status; // the habit of `wrk task t1 status=open …`
    for (const key of ['status', 'owner', 'attempt', 'result', 'instance', 'error']) {
      if (key in fields) throw new Refusal(`\`wrk task\` does not set ${key} on a fenced board`, 'use wrk claim, complete, fail, release, cancel or reopen');
    }
    return { ...fields, ...stamp(who), op: exists ? 'edit' : 'create', id: row.id } as Row;
  });
}

export interface ClaimArgs { task?: string; front?: string; ownerWorkload: Workload; ownerRef: string; why?: string }

const priority = (row: Row): number => (typeof row.priority === 'number' ? row.priority : 99);

/** The role a `--for` names: by id or by agent name. */
export function roleFor(workload: Workload, ref: string): RoleSpec {
  const role = workload.roles.find((r) => r.id === ref) ?? workload.roles.find((r) => r.kind === 'claude' && r.name === ref);
  if (!role) throw new Refusal(`"${ref}" is not a role of workload ${workload.name}`, `roles: ${workload.roles.filter((r) => r.kind === 'claude').map((r) => r.id).join(', ')}`);
  if (role.kind !== 'claude') throw new Refusal(`${role.id} is a shell, not an agent`);
  return role;
}

/** Claim a task for a role that is up now. Without `task`: the top open task that can be claimed. */
export async function claim(workload: Workload, args: ClaimArgs, who: Who, snapshot?: PaneSnapshot): Promise<Done> {
  const board = needFenced(workload);
  const role = roleFor(args.ownerWorkload, args.ownerRef);
  const snap = snapshot ?? await snapshotPanes();
  if (snap.status === 'failed') throw new Refusal(`tmux did not answer (${snap.error}), so it is not known whether ${role.name} is up`, 'try again');
  const pane = paneFor(snap.panes, args.ownerWorkload.name, role.id);
  if (!pane || pane.dead) throw new Refusal(`${role.name} is not up`, `start it: wrk up ${args.ownerWorkload.name} ${role.id}`);
  if (pane.instance === '') throw new Refusal(`${role.name} was started by an older wrk and has no instance id`, `wrk restart ${args.ownerWorkload.name} ${role.id}`);
  return appendOp(board, (fold) => {
    const front = fold.frontField;
    const rowFor = (task: Row): Row => ({
      id: task.id, op: 'claim', ...stamp(who),
      // A claim that stands is asked for again with its own attempt: the board answers "no change".
      attempt: (typeof task.attempt === 'number' ? task.attempt : 0) + (task.status === 'claimed' ? 0 : 1),
      owner: role.name, owner_workload: args.ownerWorkload.name, owner_role: role.id, instance: pane.instance,
      by_workload: who.workload, by_role: who.role,
      ...(args.why ? { why: args.why } : {}),
    });
    const fits = (task: Row): boolean => role.front === null || typeof task[front] !== 'string' || task[front] === '' || task[front] === role.front;
    if (args.task !== undefined) {
      const task = fold.rows.find((r) => r.id === args.task);
      if (!task) throw new Refusal(`no task ${args.task}`);
      if (!fits(task)) throw new Refusal(`${task.id} is on ${front} ${String(task[front])}, and ${role.name} works ${role.front}`);
      return rowFor(task);
    }
    const mine = fold.rows.find((r) => r.status === 'claimed' && r.owner_workload === args.ownerWorkload.name && r.owner_role === role.id);
    if (mine) return rowFor(mine); // the answer to a repeated `claim --next`: the claim that stands, never a second task
    const open = fold.rows
      .filter((r) => r.status === 'open' && fits(r) && (args.front === undefined || r[front] === args.front))
      .sort((a, b) => priority(a) - priority(b));
    if (open.length === 0) throw new Refusal(`no open task${args.front ? ` on ${front} ${args.front}` : ''} for ${role.name}`);
    return open.map(rowFor);
  });
}

/** What the manager sends after a claim. */
export function dispatchLine(task: Row): string {
  const text = [`${task.id} attempt ${String(task.attempt)}: ${typeof task.title === 'string' ? task.title : ''}`.trim(),
    typeof task.acceptance === 'string' && task.acceptance ? `acceptance: ${task.acceptance}` : ''].filter(Boolean).join(' | ');
  return `SendMessage(to="${String(task.owner)}", message=${JSON.stringify(text)})`;
}

function needRole(who: Who, what: string): void {
  if (who.actor !== 'role') throw new Refusal(`\`wrk ${what}\` is the owner's command and is run in the owner's pane`, 'a person gives a claim back with `wrk release`');
  if (who.instance === '') throw new Refusal('this pane has no WRK_INSTANCE', 'the role was started by an older wrk: restart it');
}

function needAttempt(attempt: number | undefined, what: string): number {
  if (attempt === undefined || !Number.isInteger(attempt) || attempt < 1) throw new Refusal(`\`wrk ${what}\` needs --attempt N: the attempt number from your dispatch`);
  return attempt;
}

/** A result path as the ledger keeps it: relative to the workload root, a regular file inside it. */
export function resultPath(workload: Workload, path: string): string {
  const abs = resolve(workload.root, path);
  if (!existsSync(abs)) throw new Refusal(`the result ${path} does not exist`, 'write the finding first, then complete');
  const real = realpathSync(abs);
  const root = realpathSync(workload.root);
  if (real !== root && !real.startsWith(root + sep)) throw new Refusal(`the result ${path} is outside the workload root`);
  if (!statSync(real).isFile()) throw new Refusal(`the result ${path} is not a file`);
  return relative(root, real);
}

/** Why the board said no, with what the owner should do now. */
function stale(fold: FencedFold, id: string, attempt: number, reason: string): Refusal {
  const task = fold.rows.find((r) => r.id === id);
  if (!task) return new Refusal(`no task ${id}`);
  const current = typeof task.attempt === 'number' ? task.attempt : 0;
  return new Refusal(`${id} attempt ${attempt}: ${reason}`,
    current !== attempt || task.status !== 'claimed'
      ? `${id} is now ${String(task.status)}${task.status === 'claimed' ? ` (attempt ${current}, owner ${String(task.owner)})` : ''}; stop work on attempt ${attempt} and tell ${!task.claimed_by || task.claimed_by === 'operator' ? 'whoever dispatched it' : String(task.claimed_by)}`
      : 'tell the manager');
}

export async function complete(workload: Workload, id: string, attempt: number | undefined, result: string | undefined, who: Who): Promise<Done> {
  const board = needFenced(workload);
  needRole(who, 'complete');
  const n = needAttempt(attempt, 'complete');
  const rel = result === undefined ? undefined : resultPath(workload, result);
  let seen: FencedFold | null = null;
  try {
    return await appendOp(board, (fold) => {
      seen = fold;
      return { id, op: 'complete', ...stamp(who), attempt: n, instance: who.instance, ...(rel !== undefined ? { result: rel } : {}) } as Row;
    });
  } catch (err) {
    throw err instanceof Refusal && seen ? stale(seen, id, n, err.message) : err;
  }
}

export async function fail(workload: Workload, id: string, attempt: number | undefined, error: string, detail: string | undefined, who: Who): Promise<Done> {
  const board = needFenced(workload);
  needRole(who, 'fail');
  const n = needAttempt(attempt, 'fail');
  let seen: FencedFold | null = null;
  try {
    return await appendOp(board, (fold) => {
      seen = fold;
      return { id, op: 'fail', ...stamp(who), attempt: n, instance: who.instance, error, ...(detail ? { detail } : {}) } as Row;
    });
  } catch (err) {
    throw err instanceof Refusal && seen ? stale(seen, id, n, err.message) : err;
  }
}

/** release, cancel, reopen: a decision of the manager or the operator. Without `attempt` it is read under the lock. */
export async function decide(workload: Workload, op: 'release' | 'cancel' | 'reopen', id: string, attempt: number | undefined, why: string, who: Who): Promise<Done> {
  const board = needFenced(workload);
  return appendOp(board, (fold) => {
    const task = fold.rows.find((r) => r.id === id);
    if (!task) throw new Refusal(`no task ${id}`);
    const current = typeof task.attempt === 'number' ? task.attempt : 0;
    return { id, op, ...stamp(who), attempt: attempt ?? current, ...(why ? { why } : {}) } as Row;
  });
}

/**
 * Retire the claims of roles that are about to be stopped or were seen gone: `interrupt`
 * with the attempt and instance of the claim as it stands. Returns the task ids.
 */
export async function retireClaims(workload: Workload, roleIds: string[], reason: string): Promise<string[]> {
  const board = workload.board;
  if (!board || !board.fenced) return [];
  return withLock(boardLock(board.file), () => {
    const fold = readBoard(board.file);
    if (!fold.fenced || !fold.state) return [];
    const retired: string[] = [];
    for (const task of fold.rows) {
      if (task.status !== 'claimed' || task.owner_workload !== workload.name || !roleIds.includes(String(task.owner_role))) continue;
      const row = { id: task.id, op: 'interrupt', ts: new Date().toISOString(), actor: 'system', attempt: task.attempt, instance: task.instance, reason } as Row;
      if (applyRow(fold.state, row, 0).kind !== 'applied') continue;
      appendLine(board.file, row);
      retired.push(task.id);
    }
    if (retired.length > 0) ensureEvents(board.file, obligations(readBoard(board.file)));
    return retired;
  });
}

/**
 * The unread events of whoever asks, as lines. Those that only inform (a task is done, an
 * attempt was taken back) are acknowledged by being shown; the others stay until
 * `wrk events --ack`.
 */
export async function showEvents(workload: Workload, who: Who, opts: { all?: boolean; ack?: string[] } = {}): Promise<{ lines: string[]; left: number }> {
  const board = workload.board;
  if (!board) return { lines: [], left: 0 };
  return withLock(boardLock(board.file), () => {
    const me = recipientOf(who);
    if (opts.ack && opts.ack.length > 0) {
      const fold = readEvents(board.file);
      for (const id of opts.ack) {
        const event = fold.events.find((e) => e.id === id);
        if (!event) throw new Refusal(`no event ${id}`, 'ids are in the first column of `wrk events`');
        if (who.actor === 'role' && (event.to === 'operator' || event.to.workload !== who.workload || event.to.role !== who.role)) {
          throw new Refusal(`event ${id} is not addressed to ${who.name}`);
        }
      }
      ackEvents(board.file, opts.ack, who.name);
    }
    const fold = readEvents(board.file);
    // A person sees everything that is unread; a role sees what is addressed to it.
    const mine = opts.all ? fold.events : who.actor === 'role' ? unreadFor(fold, me) : unread(fold);
    const lines = mine.map((e) => {
      const to = e.to === 'operator' ? 'operator' : `${e.to.workload}:${e.to.role}`;
      return `${eventLine(e)}${who.actor === 'role' && !opts.all ? '' : `  [to ${to}${fold.acked.has(e.id) ? ', read' : ''}]`}`;
    });
    // Shown is read, for what only informs and is addressed to whoever looks.
    const info = opts.all ? [] : mine.filter((e) => INFO_TYPES.includes(e.type) && !fold.acked.has(e.id) && recipientKey(e.to) === recipientKey(me)).map((e) => e.id);
    if (info.length > 0) ackEvents(board.file, info, who.name);
    return { lines, left: (who.actor === 'role' ? mine.length : unread(fold).length) - info.length };
  });
}
