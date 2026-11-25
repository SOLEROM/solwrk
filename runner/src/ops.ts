// Lifecycle operations on roles: the only code that starts, stops or respawns a pane.
import { sessionName } from '../../shared/src/ids.js';
import { binDir, cliEntry, tmuxSocket } from '../../shared/src/paths.js';
import type { RoleSpec, Workload } from '../../shared/src/spec.js';
import { applyServerOptions, listPanes, paneFor, runtimeOf, tmux, type Runtime } from '../../shared/src/tmux.js';

export interface RoleResult { role: string; action: string; ok: boolean; detail?: string }

function paneEnv(workload: Workload, role: RoleSpec): string[] {
  const path = [binDir(), ...(process.env.PATH ?? '').split(':').filter((p) => p && p !== binDir())].join(':');
  const env: Record<string, string> = {
    WRK_FILE: workload.file,
    WRK_WORKLOAD: workload.name,
    WRK_ROLE: role.id,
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

async function create(workload: Workload, role: RoleSpec): Promise<RoleResult> {
  const name = sessionName(workload.name, role.id);
  const tag = (key: string, value: string): string[] => [';', 'set-option', '-t', `=${name}:`, key, value];
  const res = await tmux([
    'new-session', '-d', '-s', name, '-x', '200', '-y', '50', '-c', workload.root,
    ...paneEnv(workload, role), ...paneArgv(workload, role),
    ...tag('@solwrk_workload', workload.name), ...tag('@solwrk_role', role.id), ...tag('@solwrk_file', workload.file),
  ]);
  return res.code === 0
    ? { role: role.id, action: 'started', ok: true }
    : { role: role.id, action: 'failed', ok: false, detail: res.stderr.trim() };
}

async function respawn(workload: Workload, role: RoleSpec, session: string, was: Runtime): Promise<RoleResult> {
  const res = await tmux([
    'respawn-pane', '-k', '-t', `=${session}:`, '-c', workload.root, ...paneEnv(workload, role), ...paneArgv(workload, role),
  ]);
  return res.code === 0
    ? { role: role.id, action: was === 'exited' ? 'restarted (had exited)' : 'restarted', ok: true }
    : { role: role.id, action: 'failed', ok: false, detail: res.stderr.trim() };
}

/** Start what is missing. A role that is up is left alone; one that exited is respawned. */
export async function up(workload: Workload, roles: RoleSpec[]): Promise<RoleResult[]> {
  await applyServerOptions();
  const panes = await listPanes();
  const out: RoleResult[] = [];
  for (const role of roles) {
    const pane = paneFor(panes, workload.name, role.id);
    const state = runtimeOf(pane);
    if (state === 'up') out.push({ role: role.id, action: 'already up', ok: true });
    else if (state === 'exited') out.push(await respawn(workload, role, pane!.session, state));
    else out.push(await create(workload, role));
  }
  return out;
}

export async function restart(workload: Workload, roles: RoleSpec[]): Promise<RoleResult[]> {
  await applyServerOptions();
  const panes = await listPanes();
  const out: RoleResult[] = [];
  for (const role of roles) {
    const pane = paneFor(panes, workload.name, role.id);
    out.push(pane ? await respawn(workload, role, pane.session, runtimeOf(pane)) : await create(workload, role));
  }
  return out;
}

export async function down(workload: Workload, roles: RoleSpec[]): Promise<RoleResult[]> {
  const panes = await listPanes();
  const out: RoleResult[] = [];
  for (const role of roles) {
    const pane = paneFor(panes, workload.name, role.id);
    if (!pane) {
      out.push({ role: role.id, action: 'not running', ok: true });
      continue;
    }
    const res = await tmux(['kill-session', '-t', `=${pane.session}`]);
    out.push(res.code === 0
      ? { role: role.id, action: 'stopped', ok: true }
      : { role: role.id, action: 'failed', ok: false, detail: res.stderr.trim() });
  }
  return out;
}

export async function roleStates(workload: Workload): Promise<{ role: RoleSpec; runtime: Runtime; session: string }[]> {
  const panes = await listPanes();
  return workload.roles.map((role) => {
    const pane = paneFor(panes, workload.name, role.id);
    return { role, runtime: runtimeOf(pane), session: pane?.session ?? sessionName(workload.name, role.id) };
  });
}

export const socketName = tmuxSocket;
