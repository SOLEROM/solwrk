// `wrk reconcile`: the recovery pass of a fenced board. Not an agent, and the only thing
// that looks at the board on a timer. One pass can be killed anywhere and run again.
//
//   tmux snapshot ── failed ──> touch no claim (nothing is known)
//        │ ok / no-server
//        v
//   board lock ─> fold ─> claim whose owner pane is gone, dead, or another instance
//        │                   └─> append `interrupt` with the claim's attempt and instance
//        │        claim whose owner lives: advisory deadlines from its activity file
//        │        events of every accepted row that are not written yet
//   unlock
//        v
//   wake hints for unread events that are due (outside the lock; a hint may be lost)
//
// A deadline only writes an event. A task changes state here in one case: its owner is
// seen gone.
import { existsSync, readFileSync } from 'node:fs';
import { activityFile } from '../../shared/src/activity.js';
import { appendLine, type Row } from '../../shared/src/board.js';
import { applyRow, readBoard } from '../../shared/src/boardops.js';
import { ensureEvents, obligations, readEvents, recipientKey, recordWakes, unread, WAKE_NOW_TYPES, type NewEvent, type Recipient, type WrkEvent } from '../../shared/src/events.js';
import { boardLock, withLock } from '../../shared/src/lock.js';
import type { Workload } from '../../shared/src/spec.js';
import { snapshotPanes, tmux, type PaneInfo, type PaneSnapshot } from '../../shared/src/tmux.js';

/** Seconds after a claim without any turn of the owner; seconds without any activity at all. */
export const NO_ACTIVITY_S = 120;
export const STALLED_S = 1200;
/** An unread event is offered again after this long, then after twice that, at most every `WAKE_MAX_S`. */
export const WAKE_FIRST_S = 30;
export const WAKE_MAX_S = 600;
/** The line typed into a recipient's pane. Fixed and without payload: a lost or garbled hint loses nothing. */
export const WAKE_MARK = '[wrk]';
export const wakeHint = (count: number): string => `${WAKE_MARK} ${count} unread event${count === 1 ? '' : 's'} — run: wrk events`;
const ENTER_DELAY_MS = 400;

export interface ReconcileResult {
  fenced: boolean;
  snapshot: PaneSnapshot['status'];
  /** Tasks whose claim was retired in this pass. */
  interrupted: string[];
  /** Events written in this pass. */
  events: WrkEvent[];
  /** Recipients a wake hint was typed to. */
  woken: string[];
}

export interface ReconcileOptions {
  now?: number;
  /** A snapshot taken by the caller; otherwise one is taken. */
  snapshot?: PaneSnapshot;
  /** Do not type wake hints (tests of the board side). */
  noWake?: boolean;
  noActivityS?: number;
  stalledS?: number;
  /** Types the hint; replaced in tests. Resolves to whether tmux took it. */
  typeHint?: (pane: PaneInfo, text: string) => Promise<boolean>;
}

interface ActivityRecord { ts: number; e: string }

/** The activity records of one role instance: the hook writes the instance into each line. */
export function instanceActivity(workload: string, role: string, instance: string): ActivityRecord[] {
  const file = activityFile(workload, role);
  if (!existsSync(file)) return [];
  const out: ActivityRecord[] = [];
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    try {
      const row = JSON.parse(line) as { ts?: unknown; e?: unknown; i?: unknown } | null;
      if (row && row.i === instance && typeof row.ts === 'number' && typeof row.e === 'string') out.push({ ts: row.ts, e: row.e });
    } catch {
      /* an empty or cut-off line */
    }
  }
  return out;
}

const ownerPane = (panes: PaneInfo[], task: Row): PaneInfo | undefined => panes.find((p) => p.workload === task.owner_workload && p.role === task.owner_role);
const managerOf = (task: Row): Recipient => (typeof task.by_role === 'string' && task.by_role !== '' ? { workload: String(task.by_workload), role: task.by_role } : 'operator');

/** The advisory event a living claim asks for now, or null. At most one of each kind per claim. */
function deadline(task: Row, now: number, noActivityS: number, stalledS: number): NewEvent | null {
  const claimed = Date.parse(String(task.claimed_ts));
  if (!Number.isFinite(claimed)) return null;
  const since = instanceActivity(String(task.owner_workload), String(task.owner_role), String(task.instance)).filter((r) => r.ts * 1000 >= claimed - 1000);
  const last = since[since.length - 1];
  const kind = !last
    ? (now - claimed > noActivityS * 1000 ? 'claim_no_activity' : null)
    : last.e === 'end' ? 'session_ended'
      : now - last.ts * 1000 > stalledS * 1000 ? 'claim_stalled' : null;
  if (!kind) return null;
  return {
    type: kind, to: managerOf(task), src: `dl:${task.id}:${String(task.attempt)}`, task: task.id, attempt: Number(task.attempt),
    subject: { workload: String(task.owner_workload), role: String(task.owner_role), name: String(task.owner), instance: String(task.instance) },
  };
}

/** Type one line into a pane and press Enter. False when tmux did not take it. */
export async function typeInto(pane: PaneInfo, text: string): Promise<boolean> {
  const target = `=${pane.session}:`;
  if ((await tmux(['send-keys', '-t', target, '-l', text])).code !== 0) return false;
  await new Promise((r) => setTimeout(r, ENTER_DELAY_MS)); // a line that arrives with its Enter is taken for a paste
  return (await tmux(['send-keys', '-t', target, 'Enter'])).code === 0;
}

/** True when this event's recipient should get a hint now. */
function due(event: WrkEvent, wakes: Map<string, { count: number; last: number }>, now: number): boolean {
  const sent = wakes.get(event.id);
  if (!sent) return WAKE_NOW_TYPES.includes(event.type) || now - Date.parse(event.ts) >= WAKE_FIRST_S * 1000;
  const wait = Math.min(WAKE_FIRST_S * 2 ** sent.count, WAKE_MAX_S);
  return now - sent.last >= wait * 1000;
}

/**
 * Type one hint to each role that has an unread event which is due. The hint is not an
 * acknowledgement and not a delivery: the events stay unread until the role says otherwise.
 */
export async function deliverWakes(boardFile: string, snapshot: PaneSnapshot, opts: ReconcileOptions = {}): Promise<string[]> {
  if (snapshot.status !== 'ok') return [];
  const now = opts.now ?? Date.now();
  const fold = readEvents(boardFile);
  const byRecipient = new Map<string, { to: Exclude<Recipient, 'operator'>; events: WrkEvent[] }>();
  for (const event of unread(fold)) {
    if (event.to === 'operator') continue; // a person reads the cockpit and `wrk status`
    const key = recipientKey(event.to);
    byRecipient.set(key, { to: event.to, events: [...(byRecipient.get(key)?.events ?? []), event] });
  }
  const woken: string[] = [];
  for (const [key, { to, events }] of byRecipient) {
    if (!events.some((e) => due(e, fold.wakes, now))) continue;
    const pane = snapshot.panes.find((p) => p.workload === to.workload && p.role === to.role);
    if (!pane || pane.dead || pane.name === '') continue; // not up, or not an agent: the events wait
    const ok = await (opts.typeHint ?? typeInto)(pane, wakeHint(events.length));
    await withLock(boardLock(boardFile), () => recordWakes(boardFile, events.map((e) => e.id), ok, new Date(now)));
    if (ok) woken.push(key);
  }
  return woken;
}

export async function reconcile(workload: Workload, opts: ReconcileOptions = {}): Promise<ReconcileResult> {
  const board = workload.board;
  const snapshot = opts.snapshot ?? await snapshotPanes();
  const none: ReconcileResult = { fenced: false, snapshot: snapshot.status, interrupted: [], events: [], woken: [] };
  if (!board) return none;
  const now = opts.now ?? Date.now();
  const result = await withLock(boardLock(board.file), () => {
    let fold = readBoard(board.file);
    if (!fold.fenced || !fold.state) return none;
    const interrupted: string[] = [];
    const advisory: NewEvent[] = [];
    for (const task of fold.rows) {
      if (task.status !== 'claimed') continue;
      if (snapshot.status === 'failed') continue; // nothing is known about any owner
      const pane = snapshot.status === 'ok' ? ownerPane(snapshot.panes, task) : undefined;
      const reason = snapshot.status === 'no-server' ? 'no_server'
        : !pane || pane.dead ? 'exit_observed'
          : pane.instance !== task.instance ? 'instance_replaced' : null;
      if (reason === null) {
        const event = deadline(task, now, opts.noActivityS ?? NO_ACTIVITY_S, opts.stalledS ?? STALLED_S);
        if (event) advisory.push(event);
        continue;
      }
      const row = { id: task.id, op: 'interrupt', ts: new Date(now).toISOString(), actor: 'system', attempt: task.attempt, instance: task.instance, reason } as Row;
      if (applyRow(fold.state, row, 0).kind !== 'applied') continue;
      appendLine(board.file, row);
      interrupted.push(task.id);
    }
    if (interrupted.length > 0) fold = readBoard(board.file);
    const events = ensureEvents(board.file, [...obligations(fold), ...advisory], new Date(now));
    return { fenced: true, snapshot: snapshot.status, interrupted, events, woken: [] } satisfies ReconcileResult;
  });
  if (!result.fenced || opts.noWake) return result;
  return { ...result, woken: await deliverWakes(board.file, snapshot, opts) };
}

/** One line that says what a pass did; empty when it did nothing. */
export function reconcileLine(workload: string, r: ReconcileResult): string {
  if (!r.fenced) return '';
  const parts = [
    r.snapshot === 'failed' ? 'tmux did not answer: no claim was touched' : '',
    r.interrupted.length ? `retired the claim of ${r.interrupted.join(', ')}` : '',
    r.events.length ? `${r.events.length} new event${r.events.length === 1 ? '' : 's'}` : '',
    r.woken.length ? `woke ${r.woken.join(', ')}` : '',
  ].filter(Boolean);
  return parts.length ? `reconcile ${workload}: ${parts.join('; ')}` : '';
}
