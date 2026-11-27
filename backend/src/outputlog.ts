// The output log of a role, read back and deleted for the cockpit. The files are written by
// the runner (shared/src/outputlog.ts); here they are only read, newest bytes first and
// never more than a fixed amount, or removed.
import { isId } from '../../shared/src/ids.js';
import { outputLogSize, readOutputLog, readWant, removeOutputLog } from '../../shared/src/outputlog.js';
import type { OutputLogView } from '../../shared/src/protocol.js';
import type { Workload } from '../../shared/src/spec.js';
import { isLogging, listPanes, paneFor } from '../../shared/src/tmux.js';
import { FileError } from './files.js';

/** The role of a request. It becomes a file name, so it must be an id; it need not be a role of the file as it is now. */
function roleOf(role: unknown): string {
  if (!isId(role)) throw new FileError('bad role');
  return role;
}

/** The newest part of a role's log. A role without a log answers `exists: false`, not an error. */
export function logView(workload: Workload, role: unknown, bytes: unknown): OutputLogView {
  const id = roleOf(role);
  let want: number;
  try {
    want = readWant(bytes);
  } catch (err) {
    throw new FileError((err as Error).message);
  }
  const log = readOutputLog(workload.name, id, want);
  if (!log) return { role: id, exists: false, size: 0, shown: 0, truncated: false, mtime: null, data: '' };
  return { role: id, exists: true, size: log.size, shown: log.bytes.length, truncated: log.truncated, mtime: log.mtime, data: log.bytes.toString('base64') };
}

/** Delete a role's log. While the role is being logged the file is emptied and the log goes on. */
export async function removeLog(workload: Workload, role: unknown): Promise<{ role: string; freed: number; emptied: boolean }> {
  const id = roleOf(role);
  if (outputLogSize(workload.name, id) === null) throw new FileError('this role has no output log', 404);
  const logging = isLogging(paneFor(await listPanes(), workload.name, id));
  const freed = removeOutputLog(workload.name, id, logging) ?? 0;
  return { role: id, freed, emptied: logging };
}
