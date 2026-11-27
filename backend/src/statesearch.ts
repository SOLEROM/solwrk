// Search across the state folders of a workload. Read-only, like the file views it is built
// on: the folders are the declared ones only, listed by `listFiles` (no hidden entries, no
// symbolic links, a bounded depth and count) and each file is read by `readFile`, which
// resolves the path again and refuses whatever is outside its root or is not text. What
// matches and every limit is in shared/src/statesearch.ts.
//
// Not to be mixed up with find.ts, which is find in a terminal's history.
import type { StateSearchResult } from '../../shared/src/protocol.js';
import type { Workload } from '../../shared/src/spec.js';
import { STATE_SEARCH, StateSearchRun, stateQuery, type StateSearchLimits } from '../../shared/src/statesearch.js';
import { FileError, listFiles, MAX_ENTRIES, readFile } from './files.js';

/** The lines of the workload's state files that hold `q`, case ignored, taken as plain text. */
export async function searchState(workload: Workload, q: unknown, limits: StateSearchLimits = STATE_SEARCH): Promise<StateSearchResult> {
  const query = stateQuery(q, limits);
  if (query === null) throw new FileError(`q must be ${limits.queryMin} to ${limits.queryMax} characters of one line`);
  const run = new StateSearchRun(query, limits);
  const roots: string[] = [];
  for (const key of Object.keys(workload.state)) {
    if (run.done) break;
    let list: Awaited<ReturnType<typeof listFiles>>;
    try {
      list = await listFiles(workload, key);
    } catch (err) {
      if (err instanceof FileError) continue; // a folder that does not exist yet, or one that leads out of the workload root
      throw err;
    }
    roots.push(key);
    if (list.length >= MAX_ENTRIES) run.cut('listing');
    for (const entry of list) {
      if (run.done) break;
      if (!run.admit(entry.size)) continue;
      try {
        const content = await readFile(workload, key, entry.path);
        if (content.truncated) run.skip('large'); // it grew since it was listed
        else run.add(key, entry.path, content.text);
      } catch (err) {
        run.skip(err instanceof FileError && err.status === 415 ? 'binary' : 'unreadable');
      }
    }
  }
  return run.result(roots);
}
