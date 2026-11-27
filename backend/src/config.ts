// The backend's own configuration: the app settings (read by shared/src/appconfig.ts, which
// the runner uses too), the folder for new workloads and the port.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadSettings } from '../../shared/src/appconfig.js';
import { repoRoot } from '../../shared/src/paths.js';

export { generalLayer, loadSettings, readLayer, workloadPath } from '../../shared/src/appconfig.js';

/** The folder in which the Config view creates a new workload, unless another is given. */
export const newWorkloadDir = (): string => loadSettings().workloads_dir || join(repoRoot(), 'workloads');

export function defaultPort(): number {
  try {
    const n = Number(readFileSync(join(repoRoot(), '.port'), 'utf8').trim());
    if (Number.isInteger(n) && n > 0 && n < 65536) return n;
  } catch {
    /* fall through */
  }
  return 6009;
}
