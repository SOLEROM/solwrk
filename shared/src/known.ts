// The list of workload files this user has started, so the cockpit can show a workload
// that is currently down. Kept in the state directory, never in a repository.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ensureDir, stateDir } from './paths.js';

const file = (): string => join(stateDir(), 'known.json');

export function knownWorkloadFiles(): string[] {
  try {
    const list: unknown = JSON.parse(readFileSync(file(), 'utf8'));
    return Array.isArray(list) ? list.filter((p): p is string => typeof p === 'string' && existsSync(p)) : [];
  } catch {
    return [];
  }
}

export function rememberWorkloadFile(path: string): void {
  const list = knownWorkloadFiles();
  if (list.includes(path)) return;
  ensureDir(stateDir());
  writeFileSync(file(), JSON.stringify([...list, path], null, 2) + '\n', { mode: 0o600 });
}

export function forgetWorkloadFile(path: string): boolean {
  const list = knownWorkloadFiles();
  if (!list.includes(path)) return false;
  writeFileSync(file(), JSON.stringify(list.filter((p) => p !== path), null, 2) + '\n', { mode: 0o600 });
  return true;
}
