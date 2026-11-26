// The sessions listed under "Other terminals": spinning a plain shell, and ending a session.
// Roles are never touched here; they start and stop through the runner.
import { homedir } from 'node:os';
import { terminalIdForOther } from '../../shared/src/ids.js';
import { tmuxSocket } from '../../shared/src/paths.js';
import type { NewTerminal, Snapshot } from '../../shared/src/protocol.js';
import { applyServerOptions, listPanes, tmux } from '../../shared/src/tmux.js';
import { FileError } from './files.js';
import type { Registry } from './registry.js';

const SHELL_PREFIX = 'sh-';
const MAX_SHELLS = 99;

/** Start a shell in a new tmux session on solWrk's socket, named with the first free `sh-N`. */
export async function spinShell(registry: Registry): Promise<NewTerminal> {
  await applyServerOptions();
  const taken = new Set((await listPanes()).map((p) => p.session));
  let n = 1;
  while (taken.has(`${SHELL_PREFIX}${n}`)) n += 1;
  if (n > MAX_SHELLS) throw new FileError(`there are already ${MAX_SHELLS} shells; remove some first`, 409);
  const session = `${SHELL_PREFIX}${n}`;
  // No command: tmux runs the user's default shell. It starts in the home folder.
  const res = await tmux(['new-session', '-d', '-s', session, '-x', '200', '-y', '50', '-c', homedir()]);
  if (res.code !== 0) throw new FileError(`tmux could not start ${session}: ${res.stderr.trim() || `exit ${res.code}`}`, 500);
  return { session, terminalId: terminalIdForOther(tmuxSocket(), session), snapshot: await registry.refreshNow() };
}

/** End a session listed under "Other terminals". A role's terminal id is not accepted. */
export async function removeOther(registry: Registry, terminalId: unknown): Promise<Snapshot> {
  const other = (await registry.refreshNow()).others.find((o) => o.terminalId === terminalId);
  if (!other) throw new FileError('unknown terminal: only a session listed under Other terminals can be removed', 404);
  const res = await tmux(['kill-session', '-t', `=${other.session}`], other.socket);
  if (res.code !== 0) throw new FileError(`tmux could not end ${other.session}: ${res.stderr.trim() || `exit ${res.code}`}`, 500);
  return registry.refreshNow();
}
