// What the tree says beside a workload's name, and the top bar about the selected one. Pure, and free of Node code: the frontend
// imports it.
import type { Runtime } from './protocol.js';

export interface WorkloadRunState {
  /** No role has a terminal: nothing is up and nothing has exited and waits to be cleared. */
  stopped: boolean;
  up: number;
  total: number;
  /** `stopped`, or a count such as `3/8 up`. */
  label: string;
}

/**
 * A workload is `stopped` when every role is `missing`. A role that exited still has its
 * tmux window (the workload can still be stopped, and cannot be removed), so a workload with
 * exited roles and none up keeps the count `0/N up`.
 */
export function workloadRunState(roles: readonly { runtime: Runtime }[]): WorkloadRunState {
  const { up, total } = runCounts(roles);
  const stopped = roles.every((r) => r.runtime === 'missing');
  return { stopped, up, total, label: stopped ? 'stopped' : `${up}/${total} up` };
}

/** The one place roles are counted by runtime: the tree and the top bar both read it. */
export function runCounts(roles: readonly { runtime: Runtime }[]): { up: number; exited: number; total: number } {
  const count = (runtime: Runtime): number => roles.filter((r) => r.runtime === runtime).length;
  return { up: count('up'), exited: count('exited'), total: roles.length };
}

/**
 * The counts in the top bar. For the selected workload: `6 of 7 roles up · 1 exited` (the
 * exited part only when a role exited). With no workload selected the roles of all workloads
 * are counted together: `6 up · 1 exited`.
 */
export function topBarCounts(roles: readonly { runtime: Runtime }[], selected: boolean): string {
  const { up, exited, total } = runCounts(roles);
  if (!selected) return `${up} up · ${exited} exited`;
  return `${up} of ${total} ${total === 1 ? 'role' : 'roles'} up${exited > 0 ? ` · ${exited} exited` : ''}`;
}

/**
 * The top bar's `project / workload` breadcrumb. A workload file has no project field, so
 * the project is the name of the workload's root folder, the one thing that is known about
 * where it works. It is null when there is no root (a workload file that does not load).
 */
export function workloadCrumb(workload: { id: string; root: string }): { project: string | null; workload: string } {
  const project = workload.root.split('/').filter((part) => part !== '').pop() ?? null;
  return { project, workload: workload.id };
}

/**
 * The line below the terminal of a role that exited: `Exited (status 3)` and what that
 * means. tmux does not always report the exit status; the line then leaves it out. The role
 * is `exited` only while tmux still holds its dead pane, so the session is in fact kept.
 */
export function exitedNote(exitStatus: number | null | undefined): { head: string; rest: string } {
  const status = exitStatus === null || exitStatus === undefined ? '' : ` (status ${exitStatus})`;
  return { head: `Exited${status}`, rest: ' — the session is kept so you can read the last screen.' };
}

/** A length of time in at most two units: `45s`, `12m`, `2h 14m`, `3d 4h`. Not a number, or below zero, is `0s`. */
export function formatDuration(ms: number): string {
  const s = Number.isFinite(ms) && ms > 0 ? Math.floor(ms / 1000) : 0;
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ${m % 60}m`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}

/**
 * How long a role has been up (`up 2h 14m`), or how long ago it exited (`exited 5m ago`).
 * Empty when the time is not known: a role that is not running, or one started by a wrk
 * that did not record its start. `now` is in ms since 1970.
 */
export function uptimeNote(role: { runtime: Runtime; startedAt?: number | null; exitedAt?: number | null }, now: number): string {
  if (role.runtime === 'up' && typeof role.startedAt === 'number') return `up ${formatDuration(now - role.startedAt)}`;
  if (role.runtime === 'exited' && typeof role.exitedAt === 'number') return `exited ${formatDuration(now - role.exitedAt)} ago`;
  return '';
}
