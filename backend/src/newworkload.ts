// Creating a workload from the Config view, and adding an existing workload file to the
// cockpit's list. A new workload is one folder holding a workload.yaml written from a
// starting point below; nothing existing is ever overwritten.
import { promises as fs } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { isId } from '../../shared/src/ids.js';
import { rememberWorkloadFile } from '../../shared/src/known.js';
import { repoRoot } from '../../shared/src/paths.js';
import type { BrowseView, NewWorkloadInfo } from '../../shared/src/protocol.js';
import { loadWorkload, parseWorkload } from '../../shared/src/spec.js';
import { newWorkloadDir } from './config.js';
import { editableWorkload, shown } from './configdocs.js';
import { FileError } from './files.js';
import type { Registry } from './registry.js';

const TEMPLATES: NewWorkloadInfo['templates'] = [
  { id: 'team', label: 'Manager and workers', desc: 'A manager, one worker and a shell, with a task board and folders for findings and reports.' },
  { id: 'solo', label: 'One agent', desc: 'A single Claude agent and a shell, with folders for findings and reports. No board.' },
  { id: 'shell', label: 'Shells only', desc: 'Two plain shells. Add agents later.' },
];

function templateText(template: string, name: string): string {
  const prefix = /^[A-Za-z0-9][A-Za-z0-9_-]{0,14}$/.test(name) ? `name_prefix: "${name}-"` : '# name_prefix: "x-"';
  const head = `# Workload "${name}". Edit it in the cockpit (Config > Workloads) or here.\n# Every key is described in help/reference/workload-file.md.\nname: ${name}\nroot: .\n`;
  const shell = '  - id: sh                         # a plain login shell in this folder\n    kind: shell\n';
  if (template === 'shell') return `${head}roles:\n${shell}  - id: sh2\n    kind: shell\n    default_up: false\n`;
  const defaults = `${prefix}               # agents are named <prefix><role id>\ndefaults:\n  permission_mode: acceptEdits\n  tools: [Bash, Read, Write, Edit, Grep, Glob]\n`;
  if (template === 'solo') {
    return `${head}${defaults}state:\n  findings: findings\n  reports: reports\nroles:\n  - id: worker\n    prompt: builtin:worker\n    boot: builtin:worker\n    pin: true\n${shell}`;
  }
  return `${head}${defaults}board:\n  file: board/queue.jsonl\nstate:\n  findings: findings\n  reports: reports\nroles:\n` +
    '  - id: mgr\n    prompt: builtin:mgr\n    boot: builtin:mgr\n    pin: true\n  - id: worker\n    prompt: builtin:worker\n    boot: builtin:worker\n' +
    `${shell}presets:\n  - { name: "Manager focus", layout: mgr-wide }\n  - { name: "Side by side", layout: grid }\n`;
}

/** A path typed by the user: absolute, or `~/…`. Anything else is refused. */
function typedPath(value: unknown, what: string): string {
  if (typeof value !== 'string' || value.trim() === '' || value.length > 1024 || /[\0\n]/.test(value)) throw new FileError(`${what} is missing`);
  const text = value.trim();
  const path = text === '~' || text.startsWith('~/') ? join(homedir(), text.slice(1)) : text;
  if (!isAbsolute(path)) throw new FileError(`${what} must be a full path, or start with ~/`);
  return resolve(path);
}

const MAX_BROWSE = 1000; // entries of one folder sent to the picker

/** One folder of the host for the file picker: subfolders and .yaml/.yml files, sorted,
 *  hidden entries left out. Names only; no file is opened. Without a folder: solWrk's own folder. */
export async function browseHost(value: unknown): Promise<BrowseView> {
  const dir = value === undefined || value === '' ? repoRoot() : typedPath(value, 'the folder');
  let real: string;
  try {
    real = await fs.realpath(dir);
  } catch {
    throw new FileError('no such folder', 404);
  }
  if (!(await fs.stat(real)).isDirectory()) throw new FileError('not a folder');
  let found;
  try {
    found = await fs.readdir(real, { withFileTypes: true });
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    throw new FileError(code === 'EACCES' ? 'this folder cannot be read' : `this folder cannot be listed (${code ?? 'error'})`, code === 'EACCES' ? 403 : 500);
  }
  const entries: BrowseView['entries'] = [];
  for (const entry of found) {
    if (entry.name.startsWith('.')) continue;
    const path = join(real, entry.name);
    let folder = entry.isDirectory();
    if (entry.isSymbolicLink()) folder = (await fs.stat(path).catch(() => null))?.isDirectory() ?? false;
    if (folder || /\.ya?ml$/i.test(entry.name)) entries.push({ name: entry.name, path: shown(path, true), folder });
  }
  entries.sort((a, b) => Number(b.folder) - Number(a.folder) || a.name.localeCompare(b.name));
  const parent = dirname(real);
  const typeable = (p: string): string => (p === homedir() ? '~' : shown(p, true));
  return { dir: typeable(real), parent: parent === real ? null : typeable(parent), entries: entries.slice(0, MAX_BROWSE), more: entries.length > MAX_BROWSE };
}

export function newWorkloadInfo(): NewWorkloadInfo {
  return { dir: shown(newWorkloadDir(), true), templates: TEMPLATES };
}

/** Create `<dir>/<name>/workload.yaml` and put it on the cockpit's list. Returns the file. */
export async function createWorkload(registry: Registry, body: { name?: unknown; dir?: unknown; template?: unknown } | null): Promise<string> {
  const name = body?.name;
  if (!isId(name)) throw new FileError('the name must be letters, digits, "-" and "_", at most 40 characters');
  if (registry.workload(name)) throw new FileError(`a workload named "${name}" is already listed`, 409);
  const template = TEMPLATES.find((t) => t.id === body?.template)?.id;
  if (!template) throw new FileError('unknown starting point');
  const standard = newWorkloadDir();
  const dir = body?.dir === undefined || body.dir === '' ? standard : typedPath(body.dir, 'the folder');
  // Only the configured folder is created on demand: a mistyped path must not grow a tree of folders.
  if (dir === standard) await fs.mkdir(dir, { recursive: true }).catch(() => undefined);
  const st = await fs.stat(dir).catch(() => null);
  if (!st?.isDirectory()) throw new FileError('that folder does not exist; create it first, or choose another', 404);
  const folder = join(await fs.realpath(dir), name);
  const file = join(folder, 'workload.yaml');
  if (!editableWorkload(file)) throw new FileError('a workload cannot live in solWrk\'s own config or state folder', 403);
  const text = templateText(template, name);
  parseWorkload(text, file); // a starting point that would not load is a bug here, not something to write
  try {
    await fs.mkdir(folder); // fails if the folder is there: an existing folder is never filled in
    await fs.writeFile(file, text, { mode: 0o644, flag: 'wx' });
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'EEXIST') throw new FileError(`${shown(folder, true)} exists already; choose another name or folder`, 409);
    throw new FileError(`the workload could not be created (${code ?? 'error'})`, code === 'EACCES' ? 403 : 500);
  }
  rememberWorkloadFile(file);
  await registry.refreshNow();
  return file;
}

/** Put an existing workload file on the cockpit's list. It must load. Returns the file. */
export async function addWorkload(registry: Registry, body: { file?: unknown } | null): Promise<string> {
  const typed = typedPath(body?.file, 'the file');
  let file: string;
  try {
    file = await fs.realpath(typed);
  } catch {
    throw new FileError('no such file', 404);
  }
  if (!editableWorkload(file)) throw new FileError('a workload file is named .yaml or .yml and lies outside solWrk\'s own folders');
  if ((await fs.stat(file)).size > 256 * 1024) throw new FileError('this file is too large to be a workload file', 413);
  let name: string;
  try {
    name = loadWorkload(file).name;
  } catch (err) {
    throw new FileError(`this is not a workload file that loads: ${(err as Error).message.split(file).join('workload file')}`, 422);
  }
  const other = registry.workload(name);
  if (other && other.file !== file) throw new FileError(`another listed file already defines a workload named "${name}"`, 409);
  rememberWorkloadFile(file);
  await registry.refreshNow();
  return file;
}
