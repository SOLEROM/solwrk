// The lifecycle gateway: the cockpit's only way to start or stop anything, and it does so
// by asking the runner. Verb, workload and roles are checked against fixed lists; the
// arguments go to execFile as an array, so nothing from the client reaches a shell.
import { execFile, execFileSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { cliEntry } from '../../shared/src/paths.js';
import type { LifecycleResult, LifecycleVerb } from '../../shared/src/protocol.js';
import type { Registry } from './registry.js';

const VERBS: readonly LifecycleVerb[] = ['up', 'down', 'restart'];

export class LifecycleError extends Error {}

let scopeWrapper: boolean | null = null;
/** Under a systemd unit, start `wrk` in its own scope so a tmux server it creates is not
 *  in the unit's cgroup and survives a stop of the cockpit. */
function useScope(): boolean {
  if (scopeWrapper === null) {
    scopeWrapper = false;
    if (process.env.INVOCATION_ID) {
      try {
        execFileSync('systemd-run', ['--user', '--scope', '--quiet', '--collect', '--', 'true'], { stdio: 'ignore', timeout: 5000 });
        scopeWrapper = true;
      } catch {
        console.error('solwrk: systemd-run is not usable; roles started from the cockpit will stop with the unit');
      }
    }
  }
  return scopeWrapper;
}

export function validateLifecycle(registry: Registry, body: unknown): { verb: LifecycleVerb; file: string; roles: string[] } {
  const b = (body ?? {}) as Record<string, unknown>;
  if (typeof b.verb !== 'string' || !VERBS.includes(b.verb as LifecycleVerb)) throw new LifecycleError('unknown verb');
  const workload = typeof b.workload === 'string' ? registry.workload(b.workload) : undefined;
  if (!workload) throw new LifecycleError('unknown workload');
  const roles = b.roles === undefined ? [] : b.roles;
  if (!Array.isArray(roles) || roles.length > 64) throw new LifecycleError('roles must be a list');
  for (const role of roles) {
    if (typeof role !== 'string' || !workload.roles.some((r) => r.id === role)) throw new LifecycleError('unknown role');
  }
  if (b.verb === 'restart' && roles.length === 0) throw new LifecycleError('restart needs a role');
  return { verb: b.verb as LifecycleVerb, file: workload.file, roles: roles as string[] };
}

export const runLifecycle = (verb: LifecycleVerb, file: string, roles: string[]): Promise<LifecycleResult> => runWrk([verb, file, ...roles]);

/** Run `wrk` with these arguments, outside the unit's cgroup when there is one. */
export function runWrk(args: string[]): Promise<LifecycleResult> {
  if (!existsSync(cliEntry())) return Promise.reject(new LifecycleError('the runner is not built'));
  const wrk = [process.execPath, cliEntry(), ...args];
  const argv = useScope() ? ['systemd-run', '--user', '--scope', '--quiet', '--collect', '--', ...wrk] : wrk;
  return new Promise((resolvePromise) => {
    execFile(argv[0], argv.slice(1), { timeout: 30_000, maxBuffer: 1 << 20 }, (err, stdout, stderr) => {
      const code = err ? (typeof (err as { code?: unknown }).code === 'number' ? (err as { code: number }).code : 1) : 0;
      resolvePromise({ code, output: (stdout + stderr).trim() });
    });
  });
}

/**
 * Run `wrk` and hand each line it prints to `onLine` as it arrives; what it writes to stderr
 * is the `output`. For the team-wide actions, which report role by role.
 */
export function streamWrk(args: string[], onLine: (line: string) => void, timeoutMs = 120_000): Promise<LifecycleResult> {
  if (!existsSync(cliEntry())) return Promise.reject(new LifecycleError('the runner is not built'));
  const wrk = [process.execPath, cliEntry(), ...args];
  const argv = useScope() ? ['systemd-run', '--user', '--scope', '--quiet', '--collect', '--', ...wrk] : wrk;
  return new Promise((resolvePromise) => {
    const child = spawn(argv[0], argv.slice(1), { stdio: ['ignore', 'pipe', 'pipe'] });
    let errors = '';
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGTERM'); }, timeoutMs);
    createInterface({ input: child.stdout }).on('line', onLine);
    child.stderr.on('data', (chunk: Buffer) => { if (errors.length < 1 << 16) errors += chunk.toString('utf8'); });
    const end = (code: number): void => {
      clearTimeout(timer);
      resolvePromise({ code, output: (timedOut ? `${errors}\nthe runner did not end in ${timeoutMs / 1000} s and was stopped` : errors).trim() });
    };
    child.on('error', (err) => { errors += err.message; end(1); });
    child.on('close', (code) => end(code ?? 1));
  });
}
