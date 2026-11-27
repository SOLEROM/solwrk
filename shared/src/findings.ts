// Who wrote a finding, and whether the scribe has filed it. Nothing new is recorded for
// this; both are read from what the roles already do:
//
//   - filed: the scribe moves a finding it has consumed to `<findings>/_filed/`
//     (runner/roles/scribe.md, step 3). A workload without a `scribe` role files nothing,
//     so there the question is not asked (`filed` is null).
//   - written by: the manager records the worker on the board when it hands out a task
//     (`wrk task <id> status=claimed owner=<worker>`), and the worker names its finding
//     `<taskid>-<slug>.md`. So the writer is the `owner` of the finding's task.
import type { Row } from './board.js';
import type { FileEntry } from './protocol.js';

/** The folder, inside the findings folder, that holds the findings the scribe has filed. */
export const FILED_DIR = '_filed';
/** The state key and the role id the built-in prompts use. */
export const FINDINGS_KEY = 'findings';
export const SCRIBE_ROLE = 'scribe';

const baseName = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

/** The board task a finding belongs to: the one whose `result` names the file, else the one whose id starts its name. */
export function taskOf(path: string, rows: Row[]): Row | null {
  const base = baseName(path);
  const byResult = rows.find((r) => typeof r.result === 'string' && baseName(r.result.trim()) === base);
  if (byResult) return byResult;
  const stem = base.replace(/\.[^.]*$/, '');
  let best: Row | null = null;
  for (const row of rows) {
    if (stem !== row.id && !stem.startsWith(`${row.id}-`) && !stem.startsWith(`${row.id}_`)) continue;
    if (!best || row.id.length > best.id.length) best = row; // t10 before t1 for `t10-x.md`
  }
  return best;
}

/** Add `author` and `filed` to the files of a findings folder. Not yet filed comes first. */
export function annotateFindings(files: FileEntry[], rows: Row[], hasScribe: boolean): FileEntry[] {
  const out = files.map((file) => {
    const owner = taskOf(file.path, rows)?.owner;
    return {
      ...file,
      author: typeof owner === 'string' && owner.trim() !== '' ? owner.trim() : null,
      filed: hasScribe ? file.path.startsWith(`${FILED_DIR}/`) : null,
    };
  });
  return out.sort((a, b) => Number(a.filed === true) - Number(b.filed === true)); // stable: path order inside each half
}
