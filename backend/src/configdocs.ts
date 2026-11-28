// The Config view's files: the general settings (config/solwrk.yaml in this folder), the
// YAML files in the local config folder (the keyboard shortcuts among them), and the
// workload files the registry knows.
// These are the only files the cockpit writes on request. A target is never a free path:
// it is one fixed file, a checked name inside the config folder, or a file the registry
// already loads. Every save is checked first and refused if the file would not load.
import { createHash, randomBytes } from 'node:crypto';
import { promises as fs, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, relative, sep } from 'node:path';
import { LineCounter, parseDocument } from 'yaml';
import { checkColors } from '../../shared/src/colors.js';
import { configDir, generalColorsFile, generalConfigFile, repoRoot, stateDir } from '../../shared/src/paths.js';
import type { ConfigDoc, ConfigEntry, ConfigForm, ConfigLayer } from '../../shared/src/protocol.js';
import { checkSettings, mergeSettings } from '../../shared/src/settings.js';
import { checkShortcuts } from '../../shared/src/shortcuts.js';
import { parseWorkload } from '../../shared/src/spec.js';
import { generalLayer } from './config.js';
import { FileError } from './files.js';
import type { Registry } from './registry.js';

const MAX_BYTES = 256 * 1024;
const GENERAL_ID = 'solwrk.yaml';
const GENERAL_COLORS = 'colors.yaml';
const LOCAL_MAIN = 'config.yaml';
/** The keyboard shortcuts: a file of this host, read by the cockpit (shared/src/shortcuts.ts has its format). */
export const LOCAL_SHORTCUTS = 'shortcuts.yaml';
/** The files that are offered before they exist: a save creates them. */
const creatable = (t: Target): boolean => t.layer === 'general' || t.id === LOCAL_MAIN || (t.layer === 'local' && t.id === LOCAL_SHORTCUTS);
/** A YAML file name in the config folder. The token file has no such name and is never reachable. */
const LOCAL_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,60}\.ya?ml$/;

interface Target { layer: ConfigLayer; id: string; file: string; form: ConfigForm; label: string; mode: number }

/**
 * A workload file may be offered only if it is named like YAML and, with links resolved,
 * lies outside solWrk's own config and state folders. The list of workload files comes
 * from settings and from tmux, so without this a setting could name the token file.
 */
export function editableWorkload(file: string): boolean {
  if (!/\.ya?ml$/i.test(file)) return false;
  const real = (p: string): string => {
    try {
      return realpathSync(p);
    } catch {
      return p;
    }
  };
  const at = real(file);
  return ![configDir(), stateDir()].map(real).some((dir) => at === dir || at.startsWith(dir + sep));
}

const sha = (text: string): string => createHash('sha256').update(text).digest('hex');

/**
 * A location for display: inside the solWrk folder as a relative path, inside home as
 * `~/…`. With `typeable`, always a path that can be typed back: full, or `~/…`.
 */
export function shown(file: string, typeable = false): string {
  const rel = relative(repoRoot(), file);
  if (!typeable && rel !== '' && !rel.startsWith('..') && !rel.startsWith(sep)) return rel;
  const home = homedir();
  return file.startsWith(home + sep) ? `~${file.slice(home.length)}` : file;
}

function target(registry: Registry, layer: unknown, id: unknown): Target {
  if (typeof id !== 'string' || id === '' || id.length > 4096 || id.includes('\0')) throw new FileError('bad config id');
  if (layer === 'general') {
    if (id === GENERAL_COLORS) return { layer, id, file: generalColorsFile(), form: 'colors', label: 'Color settings', mode: 0o644 };
    if (id !== GENERAL_ID) throw new FileError('unknown config file', 404);
    return { layer, id, file: generalConfigFile(), form: 'settings', label: 'App settings', mode: 0o644 };
  }
  if (layer === 'local') {
    if (!LOCAL_NAME.test(id)) throw new FileError('bad config file name');
    const main = id === LOCAL_MAIN;
    if (id === LOCAL_SHORTCUTS) return { layer, id, file: join(configDir(), id), form: 'shortcuts', label: 'Keyboard shortcuts', mode: 0o600 };
    return { layer, id, file: join(configDir(), id), form: main ? 'settings' : null, label: main ? 'App settings' : id, mode: 0o600 };
  }
  if (layer === 'workload') {
    if (!registry.workloadFiles().includes(id) || !editableWorkload(id)) throw new FileError('unknown workload file', 404);
    const view = registry.snapshot().workloads.find((w) => w.file === id);
    const label = view && !view.error ? view.id : basename(dirname(id));
    return { layer, id, file: id, form: 'workload', label, mode: 0o644 };
  }
  throw new FileError('unknown config layer');
}

/** The file's text, or null when it does not exist. Links and non-files are refused. */
async function read(t: Target): Promise<string | null> {
  let st;
  try {
    // A workload file may be reached through a link (the runner follows it too); a file in
    // the config folder may not, so that a link there cannot expose another file.
    st = t.layer === 'workload' ? await fs.stat(t.file) : await fs.lstat(t.file);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw new FileError('this file cannot be read', 403);
  }
  if (!st.isFile()) throw new FileError('not a regular file', 403);
  if (st.size > MAX_BYTES) throw new FileError('this file is too large to edit here', 413);
  const buf = await fs.readFile(t.file);
  if (buf.includes(0)) throw new FileError('not a text file', 415);
  return buf.toString('utf8');
}

function entry(t: Target, exists: boolean, error: string | null): ConfigEntry {
  return { layer: t.layer, id: t.id, label: t.label, path: shown(t.file), exists, form: t.form, error };
}

/** Why this text may not be saved to this file, or null if it may. */
function problem(t: Target, text: string): string | null {
  if (Buffer.byteLength(text) > MAX_BYTES) return 'the file would be larger than 256 kB';
  if (text.includes('\0')) return 'the text holds a NUL character';
  if (t.form === 'workload') {
    try {
      parseWorkload(text, t.file);
      return null;
    } catch (err) {
      return (err as Error).message.split(t.file).join(basename(t.file));
    }
  }
  const lines = new LineCounter();
  const doc = parseDocument(text, { lineCounter: lines });
  if (doc.errors.length > 0) {
    const e = doc.errors[0];
    return `line ${e.linePos?.[0].line ?? 1}: ${e.message.split('\n')[0]}`;
  }
  let data: unknown;
  try {
    data = doc.toJS(); // throws on a file that abuses aliases
  } catch (err) {
    return (err as Error).message.split('\n')[0];
  }
  if (t.form === 'shortcuts') {
    const found = checkShortcuts(data).errors;
    return found.length > 0 ? found.join('\n') : null;
  }
  if (t.form === 'colors') {
    const { errors } = checkColors(data);
    return errors.length > 0 ? errors.join('\n') : null;
  }
  if (t.form !== 'settings') return null;
  const { errors } = checkSettings(data);
  return errors.length > 0 ? errors.join('\n') : null;
}

/** Every file the Config view offers, in the order it shows them. */
export async function configTree(registry: Registry): Promise<ConfigEntry[]> {
  const out: ConfigEntry[] = [];
  const add = async (layer: ConfigLayer, id: string, error: string | null = null): Promise<void> => {
    const t = target(registry, layer, id);
    out.push(entry(t, (await read(t).catch(() => null)) !== null, error));
  };
  await add('general', GENERAL_ID);
  await add('general', GENERAL_COLORS);
  await add('local', LOCAL_MAIN);
  await add('local', LOCAL_SHORTCUTS);
  const names = await fs.readdir(configDir(), { withFileTypes: true }).catch(() => []);
  for (const name of names.filter((e) => e.isFile() && LOCAL_NAME.test(e.name) && e.name !== LOCAL_MAIN && e.name !== LOCAL_SHORTCUTS).map((e) => e.name).sort().slice(0, 50)) {
    await add('local', name);
  }
  const fixed = out.length;
  const views = registry.snapshot().workloads;
  for (const file of registry.workloadFiles().filter(editableWorkload)) await add('workload', file, views.find((w) => w.file === file)?.error ?? null);
  return [...out.slice(0, fixed), ...out.slice(fixed).sort((x, y) => x.label.localeCompare(y.label))];
}

export async function configDoc(registry: Registry, layer: unknown, id: unknown): Promise<ConfigDoc> {
  const t = target(registry, layer, id);
  const text = await read(t);
  if (text === null && !creatable(t)) throw new FileError('no such config file', 404);
  const inherited = t.form !== 'settings' ? null : mergeSettings(t.layer === 'local' ? generalLayer() : {});
  return {
    ...entry(t, text !== null, t.form === 'workload' ? problem(t, text ?? '') : null),
    text: text ?? '', sha: text === null ? null : sha(text),
    inherited: inherited as Record<string, number | string | string[]> | null,
  };
}

export function configCheck(registry: Registry, layer: unknown, id: unknown, text: unknown): string | null {
  if (typeof text !== 'string') throw new FileError('text must be a string');
  return problem(target(registry, layer, id), text);
}

/**
 * Save a file. `base` is the fingerprint the editor loaded (null: the file did not exist);
 * if the file has changed since, nothing is written. The text must pass the file's check.
 */
export function configSave(registry: Registry, layer: unknown, id: unknown, text: unknown, base: unknown): Promise<ConfigDoc> {
  // One save at a time, so that the check of `base` and the write cannot interleave with another save.
  const run = saving.then(() => saveNow(registry, layer, id, text, base));
  saving = run.catch(() => undefined);
  return run;
}
let saving: Promise<unknown> = Promise.resolve();

/**
 * Change a workload file in place: `change` gets the text on disk and returns the new one.
 * The same path as a save from the Config view, in the same queue: the result must load as
 * a workload, it replaces the file in one step, and if the file changes on disk between the
 * read and the write, nothing is written (409).
 */
export function workloadEdit(registry: Registry, file: string, change: (text: string) => string): Promise<ConfigDoc> {
  const run = saving.then(async () => {
    const now = await read(target(registry, 'workload', file));
    if (now === null) throw new FileError('no such config file', 404);
    return saveNow(registry, 'workload', file, change(now), sha(now));
  });
  saving = run.catch(() => undefined);
  return run;
}

async function saveNow(registry: Registry, layer: unknown, id: unknown, text: unknown, base: unknown): Promise<ConfigDoc> {
  if (typeof text !== 'string') throw new FileError('text must be a string');
  const t = target(registry, layer, id);
  const now = await read(t);
  if (now === null && !creatable(t)) throw new FileError('no such config file', 404);
  if ((now === null ? null : sha(now)) !== (base ?? null)) {
    throw new FileError('this file was changed by someone else since you opened it; reload it, then repeat your change', 409);
  }
  const bad = problem(t, text);
  if (bad) throw new FileError(bad, 422);
  // Write beside the file and rename, so a reader never sees half a file.
  const dest = now === null ? t.file : await fs.realpath(t.file);
  const mode = now === null ? t.mode : (await fs.stat(dest)).mode & 0o777;
  await fs.mkdir(dirname(dest), { recursive: true, mode: t.layer === 'local' ? 0o700 : 0o755 });
  const tmp = join(dirname(dest), `.${basename(dest)}.${randomBytes(6).toString('hex')}.tmp`);
  try {
    await fs.writeFile(tmp, text, { mode, flag: 'wx' });
    await fs.rename(tmp, dest);
  } catch (err) {
    await fs.rm(tmp, { force: true });
    console.error(`solwrk: cannot write ${dest}:`, err);
    throw new FileError(`the file could not be written (${(err as NodeJS.ErrnoException).code ?? 'error'})`, 500);
  }
  if (t.layer === 'workload') registry.forget(t.file);
  return configDoc(registry, layer, id);
}
