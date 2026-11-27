// Workload-level actions of the cockpit: start, restart or stop the whole team, and add or
// remove a front of a worker role. Like the lifecycle gateway, everything that touches a
// session is done by the runner; the workload file is changed through the Config view's
// save path. One such action per workload at a time.
import { addFront, baseOf, FrontError, removeFront } from '../../shared/src/fronts.js';
import { isId, terminalIdForRole } from '../../shared/src/ids.js';
import type { FrontAdded, FrontRemoved, LifecycleVerb, TeamProgress, TeamResult, TeamRoleResult } from '../../shared/src/protocol.js';
import type { Workload } from '../../shared/src/spec.js';
import { TEAM_VERBS, teamWord } from '../../shared/src/team.js';
import { workloadEdit } from './configdocs.js';
import { FileError } from './files.js';
import { runWrk, streamWrk } from './lifecycle.js';
import type { Registry } from './registry.js';

/** Which workload files have an action under way, and which. A second one is refused, not queued. */
export class Busy {
  private readonly held = new Map<string, string>();

  async run<T>(file: string, what: string, fn: () => Promise<T>): Promise<T> {
    const now = this.held.get(file);
    if (now !== undefined) throw new FileError(`"${now}" is still under way for this workload; wait until it has ended`, 409);
    this.held.set(file, what);
    try {
      return await fn();
    } finally {
      this.held.delete(file);
    }
  }
}

export function teamVerb(value: unknown): LifecycleVerb {
  if (typeof value !== 'string' || !TEAM_VERBS.includes(value as LifecycleVerb)) throw new FileError('verb must be up, restart or down');
  return value as LifecycleVerb;
}
export const teamLabel = (verb: LifecycleVerb, workload: string): string => `${teamWord(verb).action} of ${workload}`;

const isResult = (v: unknown): v is TeamRoleResult => {
  const r = v as TeamRoleResult | null;
  return typeof r === 'object' && r !== null && typeof r.role === 'string' && typeof r.action === 'string' && typeof r.ok === 'boolean';
};

/** Run `wrk <verb> <file> --all --json` and pass each role's result on as it arrives. */
export async function runTeam(verb: LifecycleVerb, workload: Workload, tell: (event: TeamProgress) => void): Promise<TeamResult> {
  const roles: TeamRoleResult[] = [];
  const other: string[] = [];
  let total = 0;
  const event = (end: boolean, result: TeamRoleResult | null): TeamProgress =>
    ({ t: 'team', workload: workload.name, verb, done: roles.length, total: Math.max(total, roles.length), end, result });
  try {
    const run = await streamWrk([verb, workload.file, '--all', '--json'], (line) => {
      let data: unknown = null;
      try {
        data = JSON.parse(line);
      } catch {
        /* not a result: kept as text below */
      }
      if (isResult(data)) {
        roles.push({ role: data.role, action: data.action, ok: data.ok, ...(typeof data.detail === 'string' ? { detail: data.detail } : {}) });
        tell(event(false, roles[roles.length - 1]));
      } else if (typeof (data as { total?: unknown } | null)?.total === 'number') total = (data as { total: number }).total;
      else if (line.trim() !== '') other.push(line);
    });
    const error = [...other, run.output].join('\n').trim();
    return { workload: workload.name, verb, code: run.code, roles, error: run.code !== 0 && roles.every((r) => r.ok) ? error || `wrk ended with status ${run.code}` : null };
  } finally {
    tell(event(true, null)); // always: a browser that shows the progress must see it end
  }
}

const bad = (err: unknown): never => {
  if (err instanceof FrontError) throw new FileError(err.message);
  throw err;
};

/** The role written as `base` in the workload file, checked: an id, and a role that has fronts. */
function baseRole(workload: Workload, base: unknown): string {
  if (!isId(base) || !workload.roles.some((r) => r.front !== null && baseOf(r) === base)) throw new FileError('role must be a role with fronts of this workload');
  return base;
}

/**
 * Add a front: write it to the workload file, then start its role. Once the file is
 * written the answer is a success, also when the role does not start: `started` says so,
 * and the file stays as it is, valid, with the new role "not running".
 */
export async function frontAdd(registry: Registry, workload: Workload, body: Record<string, unknown>): Promise<FrontAdded> {
  const base = baseRole(workload, body.role);
  if (typeof body.front !== 'string') throw new FileError('front must be a string');
  if (body.defaultUp !== undefined && typeof body.defaultUp !== 'boolean') throw new FileError('defaultUp must be true or false');
  const front = body.front;
  await workloadEdit(registry, workload.file, (text) => {
    try {
      return addFront(text, base, front, body.defaultUp !== false);
    } catch (err) {
      return bad(err);
    }
  });
  const role = `${base}-${front}`;
  await registry.refreshNow();
  // With --json the runner says what it did with the role, and nothing else.
  const said: string[] = [];
  const run = await streamWrk(['up', workload.file, role, '--json'], (line) => {
    let data: unknown = null;
    try {
      data = JSON.parse(line);
    } catch {
      /* kept as text */
    }
    if (isResult(data)) said.push(`${data.role}: ${data.action}${typeof data.detail === 'string' ? ` — ${data.detail}` : ''}`);
    else if (data === null && line.trim() !== '') said.push(line);
  }).catch((err: Error) => ({ code: 1, output: err.message }));
  const output = [...said, run.output].join('\n').trim();
  return { role, terminalId: terminalIdForRole(workload.name, role), started: run.code === 0, output, snapshot: await registry.refreshNow() };
}

/**
 * Remove a front: stop its role, then take it out of the workload file. If the role cannot
 * be stopped the file is not touched. If the file cannot be changed after the stop, the
 * error says that the role is stopped and still in the file.
 */
export async function frontRemove(registry: Registry, workload: Workload, body: Record<string, unknown>): Promise<FrontRemoved> {
  const base = baseRole(workload, body.role);
  const spec = workload.roles.find((r) => r.front !== null && r.front === body.front && baseOf(r) === base);
  if (!spec) throw new FileError('front must be a front of this role');
  const front = spec.front as string;
  if (workload.roles.filter((r) => r.front !== null && baseOf(r) === base).length === 1) {
    throw new FileError(`"${front}" is the last front of ${base}, and a role with fronts needs one. Change the role itself in the Config view.`);
  }
  const stop = await runWrk(['down', workload.file, spec.id]);
  if (stop.code !== 0) throw new FileError(`${spec.id} could not be stopped, so the workload file was not changed:\n${stop.output}`, 500);
  try {
    await workloadEdit(registry, workload.file, (text) => {
      try {
        return removeFront(text, base, front);
      } catch (err) {
        return bad(err);
      }
    });
  } catch (err) {
    await registry.refreshNow();
    if (err instanceof FileError) throw new FileError(`${spec.id} was stopped, but it is still in the workload file: ${err.message}`, err.status);
    throw err;
  }
  return { role: spec.id, snapshot: await registry.refreshNow() };
}
