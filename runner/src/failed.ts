// `wrk role-failed`: the command of the StopFailure hook (shared/src/activity.ts). An API
// error ended this role's turn, so the peer that waits for its reply would wait for good.
// Two things happen here: the failure goes into the role's activity file (the cockpit marks
// the role), and one line is typed into the manager's terminal, which wakes the manager like
// any prompt. The manager then decides: send the task again, restart the role, or skip.
// Whether the manager was told goes into the activity file too: a failure nobody was told
// about is yours to decide, and the cockpit then says "needs you".
//
// A session that Claude pauses on the error (the dialog "Session paused") fires no
// StopFailure; `wrk role-failed paused` is the command of the Notification hook that fires
// then, and reads the reason from the role's own screen.
//
// Like the activity hook it never gets in Claude's way: it prints nothing and the caller
// always exits 0.
import { spawn } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { ACTIVITY_ENV, ENDED_ARG, failureLine, PAUSED_ARG } from '../../shared/src/activity.js';
import { readBoard } from '../../shared/src/boardops.js';
import { ensureEvents } from '../../shared/src/events.js';
import { boardLock, withLock } from '../../shared/src/lock.js';
import { cliEntry } from '../../shared/src/paths.js';
import { failureNotice, failureTarget, isPauseNotification, parseStopFailure, pausedFailure, type StopFailure } from '../../shared/src/failure.js';
import { loadWorkload, type Workload } from '../../shared/src/spec.js';
import { captureScreen, listPanes, paneFor, snapshotPanes, tmux } from '../../shared/src/tmux.js';
import { deliverWakes } from './reconcile.js';

/** Between the text and Enter: a terminal program takes a line that arrives in one piece with its Enter for a paste. */
const ENTER_DELAY_MS = 400;
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

function readInput(): string {
  try {
    return readFileSync(0, 'utf8');
  } catch {
    return ''; // no input at all: the failure is still reported, as `unknown`
  }
}

/** Type the notice into the manager's pane and press Enter. False when the manager has no running pane. */
async function tellManager(workloadFile: string, roleId: string, failure: StopFailure): Promise<boolean> {
  const workload = loadWorkload(workloadFile);
  const role = workload.roles.find((r) => r.id === roleId);
  const targetId = failureTarget(roleId, workload.roles.filter((r) => r.kind === 'claude').map((r) => r.id));
  if (!role || targetId === null) return false;
  const pane = paneFor(await listPanes(), workload.name, targetId);
  if (!pane || pane.dead) return false;
  const target = `=${pane.session}:`;
  const typed = await tmux(['send-keys', '-t', target, '-l', failureNotice({ name: role.name, role: role.id }, failure)]);
  if (typed.code !== 0) return false;
  await sleep(ENTER_DELAY_MS);
  return (await tmux(['send-keys', '-t', target, 'Enter'])).code === 0;
}

/**
 * On a fenced board the failure is an event first: it is kept until the manager says it has
 * read it, and a manager that is restarted finds it again. The line typed into the
 * manager's pane is then only the hint that there is something to read. True when the hint
 * was typed.
 *
 * The event names the role and its instance, not a task: a hook that runs late cannot know
 * which claim was current when the turn failed, and the manager sees the board.
 */
async function failureEvent(workload: Workload, roleId: string, instance: string, failure: StopFailure): Promise<boolean> {
  const board = workload.board!;
  const role = workload.roles.find((r) => r.id === roleId);
  if (!role) return false;
  const targetId = failureTarget(roleId, workload.roles.filter((r) => r.kind === 'claude').map((r) => r.id));
  await withLock(boardLock(board.file), () => ensureEvents(board.file, [{
    type: 'role_failed', to: targetId === null ? 'operator' : { workload: workload.name, role: targetId },
    src: `obs:${instance}:${Date.now()}:${failure.error}`,
    subject: { workload: workload.name, role: role.id, name: role.name, instance },
    error: failure.error, ...(failure.detail ? { detail: failure.detail } : {}),
  }]));
  return (await deliverWakes(board.file, await snapshotPanes())).length > 0;
}

/** True when the workload file and its ledger both say the board is fenced. */
function fenced(workload: Workload): boolean {
  return workload.board !== null && workload.board.fenced && readBoard(workload.board.file).fenced;
}

/**
 * The role's session ended. Its process may be about to end too, and then a task it holds
 * must not wait for a reply that never comes: start one reconcile pass, a moment from now
 * and on its own, so that this hook returns at once.
 */
function reconcileSoon(env: NodeJS.ProcessEnv): void {
  if (!env.WRK_FILE) return;
  try {
    if (!loadWorkload(env.WRK_FILE).board?.fenced) return;
    spawn(process.execPath, [cliEntry(), 'reconcile', env.WRK_FILE, '--after', '2'], { detached: true, stdio: 'ignore' }).unref();
  } catch {
    /* the watcher's next pass sees it */
  }
}

/** What the role's own terminal shows now; empty when it cannot be read. */
async function ownScreen(env: NodeJS.ProcessEnv): Promise<string> {
  if (!env.WRK_WORKLOAD || !env.WRK_ROLE) return '';
  const pane = paneFor(await listPanes(), env.WRK_WORKLOAD, env.WRK_ROLE);
  return pane ? captureScreen(pane.session) : '';
}

export async function roleFailed(kind: string | undefined, env: NodeJS.ProcessEnv = process.env, input = readInput()): Promise<void> {
  let failure: StopFailure;
  if (kind === ENDED_ARG) return reconcileSoon(env);
  if (kind === PAUSED_ARG) {
    if (!isPauseNotification(input)) return; // an ordinary question: the activity hooks show it
    failure = pausedFailure(await ownScreen(env).catch(() => ''));
  } else {
    failure = parseStopFailure(input);
  }
  const file = env[ACTIVITY_ENV];
  const record = (told?: boolean): void => {
    if (!file) return;
    try {
      appendFileSync(file, failureLine(failure.error, failure.detail, Date.now(), told));
    } catch {
      /* the manager is still told */
    }
  };
  record(); // at once: telling the manager takes a moment
  let told = false;
  if (env.WRK_FILE && env.WRK_ROLE) {
    try {
      const workload = loadWorkload(env.WRK_FILE);
      told = fenced(workload)
        ? await failureEvent(workload, env.WRK_ROLE, env.WRK_INSTANCE ?? '', failure)
        : await tellManager(env.WRK_FILE, env.WRK_ROLE, failure);
    } catch {
      /* a workload file that no longer loads: the line in the activity file is what remains */
    }
  }
  record(told);
}
