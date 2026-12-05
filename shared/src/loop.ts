// The loop of an unattended workload (`loop:` in the workload file, `wrk loop`): what one
// look at the team says to do next. Pure; runner/src/loop.ts does the looking and the doing.
//
//   every few seconds
//        │
//        v
//   target role not running ──────────────> start it          (its boot turn is the turn)
//   target paused at a dialog, or ended ──> restart it
//   a role works, or shows a dialog ──────> wait
//   the team was idle for less than `quiet` ─> wait
//        │ the whole team is idle
//        v
//   goal reached? ── yes ──> end, status 0
//        │ no: only blocked tasks and no `until` ──> end, status 1 (a turn cannot unblock them)
//        v
//   one more turn for the target role (an iteration), up to `max_iterations`
//
// A turn is only ever given to a team that is idle: a manager that waits for its worker is
// idle too, and a turn typed then would be an iteration that changes nothing.
import type { HookState } from './activity.js';
import type { Row } from './board.js';
import type { Runtime } from './protocol.js';

/** One Claude role as the loop sees it. */
export interface LoopRole {
  id: string;
  runtime: Runtime;
  /** From the role's activity file. Null: no file, or nothing in it yet. */
  state: HookState | null;
  /** Ms since 1970 of the role's last activity record; 0 when there is none. */
  at: number;
  /** The role sits at Claude's "Session paused" dialog: text typed there would answer the dialog. */
  paused: boolean;
}

export interface LoopView {
  now: number;
  /** The role named by `loop.role`. */
  target: LoopRole;
  /** Every other Claude role of the workload. */
  others: LoopRole[];
  /** Ms since 1970 of the loop's own last action (a turn typed, a role started). */
  actedAt: number;
}

export type LoopStep =
  | { do: 'wait'; why: string }
  | { do: 'start' }
  | { do: 'restart'; why: string }
  | { do: 'check' };

/** What to do after one look at the team. `quietMs`: how long the whole team must have been idle. */
export function nextStep(view: LoopView, quietMs: number): LoopStep {
  const { target, others, now } = view;
  if (target.runtime !== 'up') return { do: 'start' };
  if (target.paused) return { do: 'restart', why: 'its session is paused at a dialog' };
  if (target.state === 'ended') return { do: 'restart', why: 'its session ended' };
  const up = [target, ...others.filter((r) => r.runtime === 'up')];
  const dialog = up.find((r) => r.state === 'attention');
  if (dialog) return { do: 'wait', why: `${dialog.id} shows a dialog` };
  const busy = up.find((r) => r.state === 'working');
  if (busy) return { do: 'wait', why: `${busy.id} is working` };
  const unknown = up.find((r) => r.state === null);
  if (unknown) return { do: 'wait', why: `${unknown.id} has not reported yet` };
  const last = Math.max(view.actedAt, ...up.map((r) => r.at));
  if (now - last < quietMs) return { do: 'wait', why: 'the team has only just gone idle' };
  return { do: 'check' };
}

export interface BoardCount { open: number; claimed: number; blocked: number }

export function countBoard(rows: readonly Row[]): BoardCount {
  const count = (status: string): number => rows.filter((r) => r.status === status).length;
  return { open: count('open'), claimed: count('claimed'), blocked: count('blocked') };
}

/** What the `until` command said. Null where the workload has none, or it was not run. */
export interface UntilResult { ok: boolean; note: string }

export type Goal =
  | { met: true }
  /** `stuck`: no further turn can change it, so the loop ends. */
  | { met: false; reason: string; stuck: boolean };

const tasks = (n: number, word: string): string => `${n} task${n === 1 ? '' : 's'} ${word}`;

/** True when the board itself still has work a turn can move: the `until` command is then not needed. */
export const boardHasWork = (board: BoardCount | null): boolean => board !== null && board.open + board.claimed > 0;

/**
 * Is the goal reached? The board comes first: while a task is open or claimed there is
 * work. Then `until`, when the file has one. Without `until`, blocked tasks that nobody can
 * take up are the end of what a loop can do.
 */
export function goal(board: BoardCount | null, until: UntilResult | null, hasUntil: boolean): Goal {
  if (board && boardHasWork(board)) {
    const parts = [board.open ? tasks(board.open, 'open') : '', board.claimed ? tasks(board.claimed, 'claimed') : ''].filter(Boolean);
    return { met: false, reason: parts.join(', '), stuck: false };
  }
  if (hasUntil) {
    if (until?.ok) return { met: true };
    return { met: false, reason: until?.note || 'the `until` command did not succeed', stuck: false };
  }
  if (board && board.blocked > 0) return { met: false, reason: `${tasks(board.blocked, 'blocked')}, none open`, stuck: true };
  return { met: true };
}

export type LoopState = 'running' | 'done' | 'gave_up' | 'stuck' | 'stopped';

/** What `wrk loop` keeps in the state folder, for `wrk status` and for a second `wrk loop` to see. */
export interface LoopRecord {
  pid: number;
  state: LoopState;
  iteration: number;
  maxIterations: number;
  /** ISO times. */
  started: string;
  updated: string;
  /** Why the goal is not reached, or how the loop ended. */
  note: string;
}

/** The loop in one line, as `wrk status` prints it. `alive`: whether the process of a running loop still exists. */
export function loopLine(record: LoopRecord, alive: boolean): string {
  const at = `iteration ${record.iteration} of ${record.maxIterations}`;
  switch (record.state) {
    case 'running': return alive ? `running, ${at}${record.note ? ` (${record.note})` : ''}` : `not running: its process is gone (was at ${at})`;
    case 'done': return `goal reached after ${record.iteration} iteration${record.iteration === 1 ? '' : 's'}`;
    case 'gave_up': return `gave up at ${at}: ${record.note}`;
    case 'stuck': return `ended at ${at}: ${record.note}`;
    case 'stopped': return `stopped at ${at}`;
  }
}
