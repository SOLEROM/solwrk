// `wrk loop`: run a workload as a loop with nobody at the terminals (`loop:` in the workload
// file). Not an agent: a process that looks at the team every few seconds and, while the
// goal is not reached and the whole team is idle, gives the loop role one more turn by
// typing one line into its pane. What it decides from a look is in shared/src/loop.ts.
//
// It ends by itself: status 0 when the goal is reached, 1 when it is not (the iterations or
// the minutes ran out, or only blocked tasks are left). It can be killed anywhere; the next
// `wrk loop` starts counting again, and the board holds what was done.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { activityFile, readActivity } from '../../shared/src/activity.js';
import { readBoard } from '../../shared/src/boardops.js';
import { PAUSED_ERROR } from '../../shared/src/failure.js';
import { boardHasWork, countBoard, goal, nextStep, type LoopRecord, type LoopRole, type LoopState, type LoopView, type UntilResult } from '../../shared/src/loop.js';
import { ensureDir, stateDir } from '../../shared/src/paths.js';
import { loadWorkload, loopPrompt, type LoopSpec, type RoleSpec, type Workload } from '../../shared/src/spec.js';
import { paneFor, runtimeOf, snapshotPanes, type PaneSnapshot } from '../../shared/src/tmux.js';
import { down, restart, up, type RoleResult } from './ops.js';
import { typeInto } from './reconcile.js';

/** Seconds between two looks at the team. */
export const LOOP_INTERVAL_S = 5;
/** Seconds the whole team must have been idle before the goal is checked: a message on its way to a peer wakes it within this. */
export const LOOP_QUIET_S = 15;
/** Seconds given to a role without a boot turn to come up before a line is typed into it. */
export const LOOP_SETTLE_S = 10;
/** The most seconds to wait for a started role's boot turn to end. */
const READY_MAX_S = 300;
/** The most seconds one run of the `until` command may take. */
export const UNTIL_TIMEOUT_S = 900;
const NOTE_MAX = 200;

export const LOOP_DONE = 0;
export const LOOP_NOT_REACHED = 1;

export interface LoopOptions {
  intervalS?: number;
  quietS?: number;
  settleS?: number;
  log?: (line: string) => void;
  env?: NodeJS.ProcessEnv;
}

export const loopFile = (workload: string): string => join(ensureDir(join(stateDir(), 'loop')), `${workload}.json`);

export function readLoopRecord(workload: string): LoopRecord | null {
  try {
    const row = JSON.parse(readFileSync(loopFile(workload), 'utf8')) as LoopRecord | null;
    return row !== null && typeof row === 'object' && typeof row.pid === 'number' && typeof row.state === 'string' ? row : null;
  } catch {
    return null;
  }
}

export function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function writeRecord(workload: string, record: LoopRecord): void {
  const file = loopFile(workload);
  try {
    writeFileSync(`${file}.tmp`, `${JSON.stringify(record)}\n`, { mode: 0o600 });
    renameSync(`${file}.tmp`, file);
  } catch {
    /* the record is for `wrk status`; the loop goes on without it */
  }
}

const sleep = (s: number): Promise<void> => new Promise((r) => setTimeout(r, s * 1000));
const oneLine = (text: string, max: number): string => {
  const flat = text.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').replace(/\s+/g, ' ').trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1).trimEnd()}…`;
};

/** Run the `until` command in the workload's root. Its last line of output goes into the next turn. */
export function runUntil(workload: Workload, command: string, env: NodeJS.ProcessEnv = process.env): UntilResult {
  const res = spawnSync('/bin/sh', ['-c', command], { cwd: workload.root, env, encoding: 'utf8', timeout: UNTIL_TIMEOUT_S * 1000, maxBuffer: 16 << 20, stdio: ['ignore', 'pipe', 'pipe'] });
  if (res.status === 0) return { ok: true, note: '' };
  const last = `${res.stdout ?? ''}\n${res.stderr ?? ''}`.split('\n').map((l) => l.trim()).filter(Boolean).pop() ?? '';
  const how = res.error && (res.error as NodeJS.ErrnoException).code === 'ETIMEDOUT' ? `ran longer than ${UNTIL_TIMEOUT_S} s`
    : res.status === null ? `was ended by ${res.signal ?? 'a signal'}` : `exited ${res.status}`;
  return { ok: false, note: oneLine(`\`${command}\` ${how}${last ? `: ${last}` : ''}`, NOTE_MAX) };
}

function roleView(workload: Workload, role: RoleSpec, snapshot: PaneSnapshot): LoopRole {
  const pane = paneFor(snapshot.panes, workload.name, role.id);
  const activity = readActivity(activityFile(workload.name, role.id));
  return {
    id: role.id, runtime: runtimeOf(pane), state: activity?.state ?? null, at: (activity?.ts ?? 0) * 1000,
    paused: activity?.failure?.error === PAUSED_ERROR,
  };
}

/** True when the role's activity file shows a turn that began: its boot turn was taken. */
function hadTurn(workload: Workload, role: RoleSpec): boolean {
  try {
    return readFileSync(activityFile(workload.name, role.id), 'utf8').includes('"e":"prompt"');
  } catch {
    return false;
  }
}

const failed = (results: RoleResult[]): string => results.filter((r) => !r.ok).map((r) => `${r.role}: ${r.action}${r.detail ? ` — ${r.detail}` : ''}`).join('; ');

export async function runLoop(first: Workload, opts: LoopOptions = {}): Promise<number> {
  const env = opts.env ?? process.env;
  const log = opts.log ?? ((line: string): void => console.log(`${new Date().toISOString().slice(11, 19)} ${line}`));
  const intervalS = opts.intervalS ?? LOOP_INTERVAL_S;
  const quietMs = (opts.quietS ?? LOOP_QUIET_S) * 1000;
  const settleS = opts.settleS ?? LOOP_SETTLE_S;
  const name = first.name;
  const started = Date.now();
  let workload = first;
  let loop = first.loop as LoopSpec;
  let iteration = 0;
  let actedAt = started;
  let lastWhy = '';

  const record = (state: LoopState, note: string): void => writeRecord(name, {
    pid: process.pid, state, iteration, maxIterations: loop.maxIterations, started: new Date(started).toISOString(), updated: new Date().toISOString(), note,
  });
  const end = async (state: 'done' | 'gave_up' | 'stuck', note: string): Promise<number> => {
    record(state, note);
    if (state !== 'done') {
      log(`loop ${name}: goal NOT reached after ${iteration} iteration${iteration === 1 ? '' : 's'}: ${note}. The team is left as it is.`);
      return LOOP_NOT_REACHED;
    }
    log(`loop ${name}: goal reached after ${iteration} iteration${iteration === 1 ? '' : 's'}`);
    if (loop.onDone === 'down') {
      // Its own pane, if it runs in one, is left: the pane then shows how the loop ended.
      const own = env.WRK_WORKLOAD === name ? env.WRK_ROLE : undefined;
      const results = await down(workload, workload.roles.filter((r) => r.id !== own));
      log(`loop ${name}: on_done: down — stopped ${results.filter((r) => r.action === 'stopped').map((r) => r.role).join(', ') || 'nothing'}${failed(results) ? `; ${failed(results)}` : ''}`);
    }
    return LOOP_DONE;
  };
  /** Take one more iteration. False when none is left. */
  const spend = (): boolean => {
    if (iteration >= loop.maxIterations) return false;
    iteration += 1;
    return true;
  };
  /** Wait until a role that was just started can take a typed line: its boot turn ended, or it had time to come up. */
  const ready = async (role: RoleSpec): Promise<void> => {
    const from = Date.now();
    if (role.boot === null) return sleep(settleS);
    while (Date.now() - from < READY_MAX_S * 1000) {
      if (hadTurn(workload, role) && readActivity(activityFile(name, role.id))?.state === 'idle') return;
      await sleep(Math.min(intervalS, 1));
    }
  };

  const other = readLoopRecord(name);
  if (other && other.state === 'running' && other.pid !== process.pid && alive(other.pid)) {
    log(`loop ${name}: another wrk loop runs already (pid ${other.pid}); this one does nothing`);
    return 2;
  }
  record('running', 'starting');
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
    process.once(signal, () => {
      record('stopped', `ended by ${signal}`);
      process.exit(130);
    });
  }
  log(`loop ${name}: role ${loop.role}, goal: ${[workload.board ? 'no task open or claimed' : '', loop.until ? `\`${loop.until}\` exits 0` : ''].filter(Boolean).join(' and ')}; at most ${loop.maxIterations} iterations, ${loop.maxMinutes} min${loop.freshContext ? '; a fresh context each iteration' : ''}`);
  // The team's default set, as `wrk up` starts it. Roles that are up are left alone.
  const begun = await up(workload, workload.roles.filter((r) => r.defaultUp));
  const newly = begun.filter((r) => r.ok && r.action !== 'already up').map((r) => r.role);
  if (newly.length > 0) log(`loop ${name}: started ${newly.join(', ')}`);
  if (failed(begun)) log(`loop ${name}: ${failed(begun)}`);
  actedAt = Date.now();

  for (;;) {
    await sleep(intervalS);
    if (Date.now() - started > loop.maxMinutes * 60_000) return end('gave_up', `${loop.maxMinutes} min are over (max_minutes)`);
    try { // the file may be edited while the loop runs; a version that does not load is not taken
      const fresh = loadWorkload(workload.file);
      if (fresh.loop && fresh.name === name) {
        workload = fresh;
        loop = fresh.loop;
      }
    } catch {
      /* keep the last good one */
    }
    const target = workload.roles.find((r) => r.id === loop.role);
    if (!target) return end('stuck', `the workload file no longer has the role ${loop.role}`);
    const snapshot = await snapshotPanes();
    if (snapshot.status === 'failed') continue; // nothing is known about any role
    const view: LoopView = {
      now: Date.now(), actedAt,
      target: roleView(workload, target, snapshot),
      others: workload.roles.filter((r) => r.kind === 'claude' && r.id !== target.id).map((r) => roleView(workload, r, snapshot)),
    };
    const step = nextStep(view, quietMs);
    if (step.do === 'wait') {
      if (step.why !== lastWhy && /dialog/.test(step.why)) log(`loop ${name}: waiting — ${step.why}`);
      lastWhy = step.why;
      continue;
    }
    lastWhy = '';
    if (step.do === 'start' || step.do === 'restart') {
      const why = step.do === 'start' ? `${target.id} is not running` : `${target.id}: ${step.why}`;
      if (!spend()) return end('gave_up', `${loop.maxIterations} iterations are used up (max_iterations), and ${why}`);
      record('running', why);
      const results = step.do === 'start' ? await up(workload, [target]) : await restart(workload, [target]);
      log(`loop ${name}: iteration ${iteration} of ${loop.maxIterations}: ${why} -> ${step.do === 'start' ? 'started' : 'restarted'}${failed(results) ? ` (${failed(results)})` : ''}`);
      actedAt = Date.now();
      if (!failed(results)) await ready(target);
      actedAt = Date.now();
      continue;
    }
    // The whole team is idle: is the goal reached?
    const board = workload.board ? countBoard(readBoard(workload.board.file).rows) : null;
    const until = loop.until !== null && !boardHasWork(board) ? runUntil(workload, loop.until, env) : null;
    const now = goal(board, until, loop.until !== null);
    if (now.met) return end('done', '');
    if (now.stuck) return end('stuck', `${now.reason}: a further turn cannot unblock them`);
    if (!spend()) return end('gave_up', `${loop.maxIterations} iterations are used up (max_iterations); ${now.reason}`);
    record('running', now.reason);
    if (loop.freshContext) {
      const results = await restart(workload, [target]);
      if (failed(results)) {
        log(`loop ${name}: iteration ${iteration} of ${loop.maxIterations}: ${target.id} could not be restarted (${failed(results)})`);
        actedAt = Date.now();
        continue;
      }
      await ready(target);
    }
    const pane = paneFor((await snapshotPanes()).panes, name, target.id);
    const typed = pane !== undefined && !pane.dead && await typeInto(pane, loopPrompt(workload, { iteration, reason: now.reason }));
    log(`loop ${name}: iteration ${iteration} of ${loop.maxIterations}: ${now.reason} -> ${loop.freshContext ? 'restarted and ' : ''}${typed ? `fed ${target.id}` : `could not type into ${target.id}`}`);
    actedAt = Date.now();
  }
}

/** The `loop:` line of `wrk status`, or '' for a workload that has no loop and never ran one. */
export function loopStatus(workload: Workload): { record: LoopRecord; alive: boolean } | null {
  if (!workload.loop && !existsSync(loopFile(workload.name))) return null;
  const record = readLoopRecord(workload.name);
  return record ? { record, alive: record.state === 'running' && alive(record.pid) } : null;
}
