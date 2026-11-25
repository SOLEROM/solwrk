// Cockpit configuration: ~/.config/solwrk/config.yaml (optional).
//   workloads:      [ /path/to/workload.yaml, … ]   always shown, running or not
//   extra_sockets:  [ default ]                     other tmux sockets to list under "other terminals"
//   frame_ancestors: [ http://127.0.0.1:6050 ]      origins allowed to embed the cockpit in a frame
//   allowed_hosts:  [ mybox.lan ]                   extra names this machine is reached by (with --public)
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parse } from 'yaml';
import { configDir, repoRoot } from '../../shared/src/paths.js';

export interface CockpitConfig { workloads: string[]; extraSockets: string[]; frameAncestors: string[]; allowedHosts: string[] }

export function loadConfig(): CockpitConfig {
  const file = join(configDir(), 'config.yaml');
  const out: CockpitConfig = { workloads: [], extraSockets: [], frameAncestors: [], allowedHosts: [] };
  if (!existsSync(file)) return out;
  try {
    const raw = (parse(readFileSync(file, 'utf8')) ?? {}) as Record<string, unknown>;
    const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string') : []);
    out.workloads = strings(raw.workloads).map((p) => resolve(p));
    out.frameAncestors = strings(raw.frame_ancestors).filter((o) => /^https?:\/\/[A-Za-z0-9.-]+(:\d+)?$/.test(o));
    out.allowedHosts = strings(raw.allowed_hosts).filter((h) => /^[A-Za-z0-9.-]{1,253}$/.test(h));
    out.extraSockets = strings(raw.extra_sockets).filter((s) => /^[A-Za-z0-9_.-]{1,40}$/.test(s));
  } catch (err) {
    console.error(`solwrk: ignoring ${file}: ${(err as Error).message}`);
  }
  return out;
}

export function defaultPort(): number {
  try {
    const n = Number(readFileSync(join(repoRoot(), '.port'), 'utf8').trim());
    if (Number.isInteger(n) && n > 0 && n < 65536) return n;
  } catch {
    /* fall through */
  }
  return 6009;
}
