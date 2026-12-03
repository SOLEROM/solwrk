// Lifecycle operations on roles: the only code that starts, stops or respawns a pane.
import { randomUUID } from 'node:crypto';
import { sessionName } from '../../shared/src/ids.js';
import { socketLock, withLock } from '../../shared/src/lock.js';
import { outputLogSize, pipeCommand, prepareOutputLog, removeOutputLog } from '../../shared/src/outputlog.js';
import { binDir, cliEntry, tmuxSocket } from '../../shared/src/paths.js';
import { loadWorkload, type RoleSpec, type Workload } from '../../shared/src/spec.js';
import { applyServerOptions, isLogging, listPanes, paneFor, paneTimes, runtimeOf, snapshotPanes, tmux, type PaneInfo, type PaneSnapshot, type Runtime } from '../../shared/src/tmux.js';
import { retireClaims } from './fenced.js';

export interface RoleResult { role: string; action: string; ok: boolean; detail?: string }

function paneEnv(workload: Workload, role: RoleSpec, instance: string): string[] {
  const path = [binDir(), ...(process.env.PATH ?? '').split(':').filter((p) => p && p !== binDir())].join(':');
  const env: Record<string, string> = {
    WRK_FILE: workload.file,
    WRK_WORKLOAD: workload.name,
    WRK_ROLE: role.id,
    WRK_INSTANCE: instance,
    WRK_FRONT: role.front ?? '',
    WRK_BIN: binDir(),
    PATH: path,
  };
  return Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`]);
}

// The pane runs `wrk launch`, which renders the prompt and execs the real command. The
// prompt never travels through tmux's command line, so its length is not limited by tmux.
const paneArgv = (workload: Workload, role: RoleSpec): string[] => [
  process.execPath, cliEntry(), 'launch', workload.file, role.id,
];

export function findRoles(workload: Workload, ids: string[]): RoleSpec[] {
  return ids.map((id) => {
    const role = workload.roles.find((r) => r.id === id);
    if (!role) {
      throw new Error(`"${id}" is not a role of workload ${workload.name} (roles: ${workload.roles.map((r) => r.id).join(', ')})`);
    }
    return role;
  });
}

/**
 * The tag that records when a pane's process was started, in ms since 1970. tmux 3.4 has no
 * such value of its own, and `session_created` does not move when a pane is respawned.
 */
const startedTag = (): string => String(Date.now());

/**
 * A role instance: one start of a role's process. A new random id on every start and
 * restart, in the pane's environment (`WRK_INSTANCE`) and on its session
 * (`@solwrk_instance`). A claim on a fenced board names the instance it was given to, so a
 * process from before a restart cannot complete it.
 */
const newInstance = (): string => randomUUID();

const tmuxDown = (roles: RoleSpec[], snap: PaneSnapshot): RoleResult[] =>
  roles.map((role) => ({ role: role.id, action: 'failed', ok: false, detail: `tmux did not answer (${snap.error}); nothing was changed` }));

/** Another file that already runs a workload of this name: its panes would be taken for this one's. */
function sameName(workload: Workload, panes: PaneInfo[]): string | null {
  return panes.find((p) => p.workload === workload.name && p.file !== '' && p.file !== workload.file)?.file ?? null;
}
const nameClash = (roles: RoleSpec[], workload: Workload, file: string): RoleResult[] =>
  roles.map((role) => ({ role: role.id, action: 'refused', ok: false, detail: `a workload named "${workload.name}" already runs from ${file}. Give one of the two files another name.` }));

/** Retire the claims a role holds before its process is replaced or stopped. Null: done (or nothing to do). */
async function retire(workload: Workload, role: RoleSpec, reason: string): Promise<RoleResult | null> {
  try {
    await retireClaims(workload, [role.id], reason);
    return null;
  } catch (err) {
    return { role: role.id, action: 'failed', ok: false, detail: `its claim on the board could not be retired (${(err as Error).message}); the role was left as it is` };
  }
}

/** The tag that records a role's agent name on its session, so that another workload can see the name is taken. */
const nameTag = (role: RoleSpec): string => (role.kind === 'claude' ? role.name : '');

/**
 * Agent names in use by running roles of OTHER workloads on this socket: name → workload.
 * Claude delivers a message by agent name, and a name that two sessions share cannot be
 * addressed (checked with real sessions: README, "Checked with real Claude sessions").
 */
function namesTaken(workload: Workload, panes: PaneInfo[]): Map<string, string> {
  const taken = new Map<string, string>();
  const files = new Map<string, Workload | null>();
  for (const pane of panes) {
    if (pane.dead || pane.workload === '' || pane.workload === workload.name) continue;
    let name = pane.name;
    if (name === '' && pane.file !== '') { // started by a wrk that did not tag the name yet
      if (!files.has(pane.file)) {
        try {
          files.set(pane.file, loadWorkload(pane.file));
        } catch {
          files.set(pane.file, null);
        }
      }
      const role = files.get(pane.file)?.roles.find((r) => r.id === pane.role);
      name = role?.kind === 'claude' ? role.name : '';
    }
    if (name !== '') taken.set(name, pane.workload);
  }
  return taken;
}

function refused(role: RoleSpec, taken: Map<string, string>): RoleResult | null {
  const other = role.kind === 'claude' ? taken.get(role.name) : undefined;
  if (other === undefined) return null;
  return {
    role: role.id, action: 'refused', ok: false,
    detail: `an agent named "${role.name}" already runs in workload ${other}, and a message to a name that two agents share is not delivered. Set a different name_prefix in one of the two workload files.`,
  };
}

/**
 * The `pipe-pane` command that goes with a start of the role. With `output_log: true` the
 * log gets its start line and tmux copies the pane's output to the writer; without it a
 * pipe left from an earlier start is closed (`closeOld`), so that a role is never logged
 * after the option was taken out. A log that cannot be written does not keep the role from
 * starting: `note` then says why it runs without one.
 */
function logPipe(workload: Workload, role: RoleSpec, target: string, closeOld: boolean): { args: string[]; note?: string } {
  const close = closeOld ? [';', 'pipe-pane', '-t', target] : [];
  if (!workload.outputLog) return { args: close };
  try {
    const file = prepareOutputLog(workload.name, role.id);
    return { args: [';', 'pipe-pane', '-t', target, pipeCommand(file, workload.outputLog.maxKb)] };
  } catch (err) {
    return { args: close, note: `no output log: ${(err as Error).message}` };
  }
}

async function create(workload: Workload, role: RoleSpec): Promise<RoleResult> {
  const name = sessionName(workload.name, role.id);
  const instance = newInstance();
  const log = logPipe(workload, role, `=${name}:`, false);
  const tag = (key: string, value: string): string[] => [';', 'set-option', '-t', `=${name}:`, key, value];
  const res = await tmux([
    'new-session', '-d', '-s', name, '-x', '200', '-y', '50', '-c', workload.root,
    ...paneEnv(workload, role, instance), ...paneArgv(workload, role),
    ...tag('@solwrk_workload', workload.name), ...tag('@solwrk_role', role.id), ...tag('@solwrk_name', nameTag(role)), ...tag('@solwrk_started', startedTag()),
    ...tag('@solwrk_instance', instance),
    ...tag('@solwrk_file', workload.file),
    ...log.args, // in the same tmux command: the pipe is open before the pane's first output is read
  ]);
  return res.code === 0
    ? { role: role.id, action: 'started', ok: true, ...(log.note ? { detail: log.note } : {}) }
    : { role: role.id, action: 'failed', ok: false, detail: res.stderr.trim() };
}

async function respawn(workload: Workload, role: RoleSpec, session: string, was: Runtime): Promise<RoleResult> {
  const log = logPipe(workload, role, `=${session}:`, true);
  const instance = newInstance();
  const res = await tmux([
    'respawn-pane', '-k', '-t', `=${session}:`, '-c', workload.root, ...paneEnv(workload, role, instance), ...paneArgv(workload, role),
    ';', 'set-option', '-t', `=${session}:`, '@solwrk_name', nameTag(role),
    ';', 'set-option', '-t', `=${session}:`, '@solwrk_instance', instance,
    ';', 'set-option', '-t', `=${session}:`, '@solwrk_started', startedTag(),
    ...log.args, // a new pipe takes the place of the old one: the log goes on in the same file
  ]);
  return res.code === 0
    ? { role: role.id, action: was === 'exited' ? 'restarted (had exited)' : 'restarted', ok: true, ...(log.note ? { detail: log.note } : {}) }
    : { role: role.id, action: 'failed', ok: false, detail: res.stderr.trim() };
}

/**
 * Lifecycle operations run one at a time per tmux socket, so two `wrk up` cannot both pass
 * the name checks, and on a snapshot that is good: a tmux that did not answer says nothing
 * about what runs, and then nothing is started, replaced or stopped.
 */
const serialized = <T>(fn: () => Promise<T>): Promise<T> => withLock(socketLock(tmuxSocket()), fn);

/** Start what is missing. A role that is up is left alone; one that exited is respawned. */
export function up(workload: Workload, roles: RoleSpec[]): Promise<RoleResult[]> {
  return serialized(async () => {
    await applyServerOptions();
    const snap = await snapshotPanes();
    if (snap.status === 'failed') return tmuxDown(roles, snap);
    const panes = snap.panes;
    const clash = sameName(workload, panes);
    if (clash) return nameClash(roles, workload, clash);
    const taken = namesTaken(workload, panes);
    const out: RoleResult[] = [];
    for (const role of roles) {
      const pane = paneFor(panes, workload.name, role.id);
      const state = runtimeOf(pane);
      const no = refused(role, taken);
      if (state === 'up') out.push({ role: role.id, action: 'already up', ok: true });
      else if (no) out.push(no);
      // The process that held a claim is gone: the claim goes before a new instance takes the pane.
      else if (state === 'exited') out.push(await retire(workload, role, 'exit_observed') ?? await respawn(workload, role, pane!.session, state));
      else out.push(await create(workload, role));
    }
    return out;
  });
}

export interface RestartOptions {
  /**
   * Restart only if the role still runs as this instance. Whoever acts on an event names the
   * instance the event is about, so that a late reaction cannot kill a replacement.
   */
  expectInstance?: string;
}

export function restart(workload: Workload, roles: RoleSpec[], opts: RestartOptions = {}): Promise<RoleResult[]> {
  return serialized(async () => {
    await applyServerOptions();
    const snap = await snapshotPanes();
    if (snap.status === 'failed') return tmuxDown(roles, snap);
    const panes = snap.panes;
    const clash = sameName(workload, panes);
    if (clash) return nameClash(roles, workload, clash);
    const taken = namesTaken(workload, panes);
    const out: RoleResult[] = [];
    for (const role of roles) {
      const pane = paneFor(panes, workload.name, role.id);
      const no = refused(role, taken);
      if (no) out.push(no);
      else if (opts.expectInstance !== undefined && pane?.instance !== opts.expectInstance) {
        out.push({ role: role.id, action: 'refused', ok: false, detail: `it does not run as instance ${opts.expectInstance} (any more); nothing was changed` });
      } else {
        // First the board, then the process: an old process cannot complete a claim that is retired.
        out.push(await retire(workload, role, pane && !pane.dead ? 'restart' : 'exit_observed')
          ?? (pane ? await respawn(workload, role, pane.session, runtimeOf(pane)) : await create(workload, role)));
      }
    }
    return out;
  });
}

export function down(workload: Workload, roles: RoleSpec[]): Promise<RoleResult[]> {
  return serialized(async () => {
    const snap = await snapshotPanes();
    if (snap.status === 'failed') return tmuxDown(roles, snap);
    const panes = snap.panes;
    const out: RoleResult[] = [];
    for (const role of roles) {
      const pane = paneFor(panes, workload.name, role.id);
      if (!pane) {
        out.push({ role: role.id, action: 'not running', ok: true });
        continue;
      }
      const kept = await retire(workload, role, pane.dead ? 'exit_observed' : 'down');
      if (kept) {
        out.push(kept);
        continue;
      }
      const res = await tmux(['kill-session', '-t', `=${pane.session}`]);
      out.push(res.code === 0
        ? { role: role.id, action: 'stopped', ok: true }
        : { role: role.id, action: 'failed', ok: false, detail: res.stderr.trim() });
    }
    return out;
  });
}

export async function roleStates(workload: Workload): Promise<{ role: RoleSpec; runtime: Runtime; session: string; startedAt: number | null; exitedAt: number | null; logging: boolean; instance: string }[]> {
  const panes = await listPanes();
  return workload.roles.map((role) => {
    const pane = paneFor(panes, workload.name, role.id);
    return { role, runtime: runtimeOf(pane), session: pane?.session ?? sessionName(workload.name, role.id), ...paneTimes(pane), logging: isLogging(pane), instance: pane && !pane.dead ? pane.instance : '' };
  });
}

/** Delete the output logs of roles. One that is being written is emptied, not removed, and goes on from there. */
export async function deleteLogs(workload: Workload, roles: RoleSpec[]): Promise<RoleResult[]> {
  const panes = await listPanes();
  return roles.map((role) => {
    const logging = isLogging(paneFor(panes, workload.name, role.id));
    try {
      const freed = removeOutputLog(workload.name, role.id, logging);
      if (freed === null) return { role: role.id, action: 'no log', ok: true };
      return { role: role.id, action: logging ? 'log emptied (still being written)' : 'log deleted', ok: true };
    } catch (err) {
      return { role: role.id, action: 'failed', ok: false, detail: (err as Error).message };
    }
  });
}

/** Each role's log on disk in bytes (null: none), and whether it is being written now. */
export async function logStates(workload: Workload): Promise<{ role: RoleSpec; size: number | null; logging: boolean }[]> {
  const panes = await listPanes();
  return workload.roles.map((role) => ({
    role, size: outputLogSize(workload.name, role.id), logging: isLogging(paneFor(panes, workload.name, role.id)),
  }));
}

export const socketName = tmuxSocket;
