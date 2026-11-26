// What this user's menu of workloads holds, kept in the state directory and never in a
// repository, so it survives a restart of the service:
//   known.json  the workload files that were started or added (so one that is down still shows)
//   menu.json   the files removed from the menu, and the workload that was open last
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isId } from './ids.js';
import { ensureDir, stateDir } from './paths.js';

const file = (): string => join(stateDir(), 'known.json');
const menuFile = (): string => join(stateDir(), 'menu.json');

export interface Menu { open: string | null; hidden: string[] }

/** Replace a state file in one step, so a reader never sees half of it. */
function write(path: string, value: unknown): void {
  ensureDir(stateDir());
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });
  renameSync(tmp, path);
}

const paths = (list: unknown): string[] =>
  Array.isArray(list) ? [...new Set(list.filter((p): p is string => typeof p === 'string'))] : [];

/** Every remembered path, also one that is missing right now (a folder not mounted, say). */
function allKnown(): string[] {
  try {
    return paths(JSON.parse(readFileSync(file(), 'utf8')));
  } catch {
    return [];
  }
}

/** The remembered workload files that exist. */
export const knownWorkloadFiles = (): string[] => allKnown().filter((p) => existsSync(p));

export function readMenu(): Menu {
  try {
    const raw = JSON.parse(readFileSync(menuFile(), 'utf8')) as { open?: unknown; hidden?: unknown } | null;
    return { open: isId(raw?.open) ? raw.open : null, hidden: paths(raw?.hidden) };
  } catch {
    return { open: null, hidden: [] };
  }
}

/** The files taken off the menu. One whose roles run is shown all the same. */
export const hiddenWorkloadFiles = (): string[] => readMenu().hidden;

/** Remember which workload the cockpit shows, for the next page load. */
export function setOpenWorkload(id: string | null): void {
  const menu = readMenu();
  if (menu.open !== id) write(menuFile(), { ...menu, open: id });
}

/** Put a file on the menu (again). */
export function rememberWorkloadFile(path: string): void {
  const menu = readMenu();
  if (menu.hidden.includes(path)) write(menuFile(), { ...menu, hidden: menu.hidden.filter((p) => p !== path) });
  const list = allKnown();
  if (!list.includes(path)) write(file(), [...list, path]);
}

/** Drop a file from the known list. True if it was on it. */
export function forgetWorkloadFile(path: string): boolean {
  const list = allKnown();
  if (!list.includes(path)) return false;
  write(file(), list.filter((p) => p !== path));
  return true;
}

/**
 * Take a file off the menu wherever it is listed: it leaves the known list, and a file
 * that a settings file names stays out too. The file itself is not touched.
 */
export function hideWorkloadFile(path: string): void {
  forgetWorkloadFile(path);
  const menu = readMenu();
  if (!menu.hidden.includes(path)) write(menuFile(), { ...menu, hidden: [...menu.hidden, path] });
}
