// Control events: what a role must hear about, kept until it says it has heard.
//
//   accepted ledger row ──┐
//   hook observation ─────┼──> event (id = hash of type + source + recipient)
//   reconcile observation ┘         │ written once: a second write of the same id is a no-op
//                                   v
//                    <state dir>/events/<board key>.jsonl  (one file per physical board)
//                                   │
//             wake hint (may be lost) ──> recipient runs `wrk events` ──> ack record
//
// The ledger stays the only authority on tasks: an event never changes one. The events of
// accepted rows are derived from the fold (`obligations`), so a writer that died between the
// ledger row and its event loses nothing: the next command or reconcile pass writes it.
// Reads and appends happen under the board's lock (shared/src/lock.ts); this module does
// not lock.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { appendLine } from './board.js';
import type { AcceptedOp, FencedFold } from './boardops.js';
import { boardKey } from './lock.js';
import { ensureDir, stateDir } from './paths.js';

export type EventType =
  | 'completed' | 'task_failed' | 'attempt_retired' | 'recovery_required'
  | 'role_failed' | 'role_exited'
  | 'claim_no_activity' | 'claim_stalled' | 'session_ended'
  | 'ignored_row';

/** A role of a workload, or the person at the keyboard. */
export type Recipient = { workload: string; role: string } | 'operator';

export interface WrkEvent {
  id: string;
  ts: string;
  type: EventType;
  to: Recipient;
  /** What the event is derived from. With the type and the recipient it makes the id. */
  src: string;
  task?: string;
  attempt?: number;
  /** The role the event is about. */
  subject?: { workload: string; role: string; name?: string; instance?: string };
  error?: string;
  detail?: string;
}
export type NewEvent = Omit<WrkEvent, 'id' | 'ts'>;

/** Shown and acknowledged by the recipient's next board command: nothing has to be decided. */
export const INFO_TYPES: readonly EventType[] = ['completed', 'attempt_retired'];
/** No reply of a peer brings these: the recipient is woken as soon as they are written. */
export const WAKE_NOW_TYPES: readonly EventType[] = ['recovery_required', 'role_failed', 'role_exited', 'claim_no_activity', 'claim_stalled', 'session_ended'];

export const eventsDir = (): string => join(stateDir(), 'events');
export const eventsFile = (boardFile: string): string => join(eventsDir(), `${boardKey(boardFile)}.jsonl`);

export const recipientKey = (to: Recipient): string => (to === 'operator' ? 'operator' : `${to.workload}:${to.role}`);
export const eventId = (type: string, src: string, to: Recipient): string =>
  createHash('sha256').update(`${type}\n${src}\n${recipientKey(to)}`).digest('hex').slice(0, 12);

export interface EventFold {
  /** Every event, in the order written. */
  events: WrkEvent[];
  acked: Set<string>;
  /** Wake attempts per event: how many, and when the last one was (ms since 1970). */
  wakes: Map<string, { count: number; last: number }>;
}

export function foldEvents(text: string): EventFold {
  const byId = new Map<string, WrkEvent>();
  const acked = new Set<string>();
  const wakes = new Map<string, { count: number; last: number }>();
  for (const line of text.split('\n')) {
    let row: Record<string, unknown> | null;
    try {
      row = JSON.parse(line) as Record<string, unknown> | null;
    } catch {
      continue; // an empty or cut-off line
    }
    if (row === null || typeof row !== 'object') continue;
    if (typeof row.ack === 'string') acked.add(row.ack);
    else if (typeof row.wake === 'string') {
      const was = wakes.get(row.wake) ?? { count: 0, last: 0 };
      wakes.set(row.wake, { count: was.count + 1, last: Math.max(was.last, Date.parse(String(row.ts)) || 0) });
    } else if (typeof row.id === 'string' && typeof row.type === 'string' && !byId.has(row.id)) byId.set(row.id, row as unknown as WrkEvent);
  }
  return { events: [...byId.values()], acked, wakes };
}

export const readEvents = (boardFile: string): EventFold => {
  const file = eventsFile(boardFile);
  return foldEvents(existsSync(file) ? readFileSync(file, 'utf8') : '');
};

const sameRecipient = (a: Recipient, b: Recipient): boolean => recipientKey(a) === recipientKey(b);
export const unreadFor = (fold: EventFold, to: Recipient): WrkEvent[] => fold.events.filter((e) => sameRecipient(e.to, to) && !fold.acked.has(e.id));
export const unread = (fold: EventFold): WrkEvent[] => fold.events.filter((e) => !fold.acked.has(e.id));

/** Write the events that are not in the file yet. Returns those it wrote. The caller holds the board's lock. */
export function ensureEvents(boardFile: string, wanted: NewEvent[], now = new Date()): WrkEvent[] {
  if (wanted.length === 0) return [];
  const have = new Set(readEvents(boardFile).events.map((e) => e.id));
  const written: WrkEvent[] = [];
  for (const one of wanted) {
    const id = eventId(one.type, one.src, one.to);
    if (have.has(id)) continue;
    have.add(id);
    const event: WrkEvent = { id, ts: now.toISOString(), ...one };
    ensureDir(eventsDir());
    appendLine(eventsFile(boardFile), event);
    written.push(event);
  }
  return written;
}

/** Acknowledge events. An id that is acknowledged already is left alone. The caller holds the board's lock. */
export function ackEvents(boardFile: string, ids: string[], by: string, now = new Date()): void {
  const fold = readEvents(boardFile);
  for (const id of new Set(ids)) {
    if (!fold.acked.has(id)) appendLine(eventsFile(boardFile), { ack: id, by, ts: now.toISOString() });
  }
}

/** Record that a wake hint was sent for these events. The caller holds the board's lock. */
export function recordWakes(boardFile: string, ids: string[], ok: boolean, now = new Date()): void {
  for (const id of ids) appendLine(eventsFile(boardFile), { wake: id, ok, ts: now.toISOString() });
}

const manager = (op: AcceptedOp): Recipient => (op.byRole ? { workload: op.byWorkload, role: op.byRole } : 'operator');
const subjectOf = (op: AcceptedOp): WrkEvent['subject'] => ({ workload: op.ownerWorkload, role: op.ownerRole, name: op.owner, instance: op.instance });

/** Reasons of an `interrupt` that say the owner's process was seen gone. */
export const EXIT_REASONS = ['exit_observed', 'no_server', 'instance_replaced'];

/**
 * The events the accepted rows of a ledger ask for. A pure function of the fold: asking
 * again gives the same events with the same ids.
 */
export function obligations(fold: FencedFold): NewEvent[] {
  const out: NewEvent[] = [];
  for (const op of fold.ops) {
    const src = `L${op.line}`;
    const about = { src, task: op.id, attempt: op.attempt, subject: subjectOf(op) };
    switch (op.op) {
      case 'complete':
        out.push({ type: 'completed', to: manager(op), ...about, ...(op.result ? { detail: op.result } : {}) });
        break;
      case 'fail':
        out.push({ type: 'task_failed', to: manager(op), ...about, error: op.error, ...(op.detail ? { detail: op.detail } : {}) });
        break;
      case 'interrupt':
        if (EXIT_REASONS.includes(op.reason)) out.push({ type: 'role_exited', to: manager(op), ...about, detail: op.reason });
        out.push({ type: op.status === 'open' ? 'attempt_retired' : 'recovery_required', to: manager(op), ...about, detail: op.reason });
        break;
      case 'release':
      case 'cancel': {
        if (op.was !== 'claimed') break;
        out.push({ type: 'attempt_retired', to: { workload: op.ownerWorkload, role: op.ownerRole }, ...about, detail: op.op });
        const byManager = op.actor === 'role' && op.actorWorkload === op.byWorkload && op.actorRole === op.byRole;
        if (!byManager) out.push({ type: 'attempt_retired', to: manager(op), ...about, detail: op.op });
        break;
      }
      default:
        break;
    }
  }
  for (const row of fold.ignored) {
    out.push({ type: 'ignored_row', to: 'operator', src: `L${row.line}`, task: row.id, detail: `line ${row.line}${row.op ? ` (${row.op})` : ''}: ${row.reason}` });
  }
  return out;
}

/** One event as a line of text. */
export function eventLine(e: WrkEvent): string {
  const who = e.subject ? ` ${e.subject.name || e.subject.role}` : '';
  const task = e.task ? ` ${e.task}${e.attempt ? ` attempt ${e.attempt}` : ''}` : '';
  const what: Record<EventType, string> = {
    completed: `done${task} by${who}${e.detail ? ` @ ${e.detail}` : ''}`,
    task_failed: `failed${task} by${who}: ${e.error ?? ''}${e.detail ? ` — ${e.detail}` : ''}. The task is blocked: decide (reopen, cancel, or tell the human)`,
    attempt_retired: `${task.trim()} was taken back (${e.detail ?? ''}): stop any work on that attempt`,
    recovery_required: `${task.trim()} was interrupted (${e.detail ?? ''}) and is blocked. Its work may be half done: check, then \`wrk reopen ${e.task ?? ''}\` or \`wrk cancel ${e.task ?? ''}\``,
    role_failed: `agent${who} stopped on an API error: ${e.error ?? 'unknown'}${e.detail ? ` — "${e.detail}"` : ''}. It will not reply: send its task again, restart it, or skip the task`,
    role_exited: `agent${who} is gone${task ? ` while it held${task}` : ''} (${e.detail ?? ''})`,
    claim_no_activity: `${task.trim()}:${who} has not started a turn since the claim. Was the dispatch sent?`,
    claim_stalled: `${task.trim()}:${who} shows no activity for a long time`,
    session_ended: `${task.trim()}:${who} ended its session while it held the task; its pane is still up. Check it`,
    ignored_row: `a ledger row was ignored — ${e.detail ?? ''}`,
  };
  return `${e.id}  ${e.type.padEnd(17)} ${what[e.type] ?? ''}`;
}
