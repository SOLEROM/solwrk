// The app settings, read from two YAML layers (see shared/src/settings.ts for the keys):
//   general  config/solwrk.yaml in the solWrk folder   (kept in git)
//   local    ~/.config/solwrk/config.yaml              (this host only; wins over general)
// Both files are optional. A wrong entry is ignored with a message; the rest still counts.
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { parse } from 'yaml';
import { generalConfigFile, localConfigFile, repoRoot } from '../../shared/src/paths.js';
import { checkSettings, mergeSettings, type AppSettings } from '../../shared/src/settings.js';

/** A workload path from a settings file: `~/` is the home folder, a relative path starts at `base`. */
export const workloadPath = (base: string, path: string): string =>
  path === '~' || path.startsWith('~/') ? join(homedir(), path.slice(1)) : resolve(base, path);

/** The valid part of one layer. A missing file is an empty layer. Relative workload paths start at `base`. */
export function readLayer(file: string, base: string): Partial<AppSettings> {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') console.error(`solwrk: cannot read ${file}: ${(err as Error).message}`);
    return {};
  }
  let raw: unknown;
  try {
    raw = parse(text);
  } catch (err) {
    console.error(`solwrk: ignoring ${file}: ${(err as Error).message.split('\n')[0]}`);
    return {};
  }
  const { values, errors } = checkSettings(raw);
  for (const error of errors) console.error(`solwrk: ${file}: ignoring ${error}`);
  if (values.workloads) values.workloads = values.workloads.map((p) => workloadPath(base, p));
  if (values.workloads_dir) values.workloads_dir = workloadPath(base, values.workloads_dir);
  return values;
}

export const generalLayer = (): Partial<AppSettings> => readLayer(generalConfigFile(), repoRoot());

/** The settings in force: built-in defaults, then the general layer, then the local one. */
export function loadSettings(): AppSettings {
  return mergeSettings(generalLayer(), readLayer(localConfigFile(), dirname(localConfigFile())));
}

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
