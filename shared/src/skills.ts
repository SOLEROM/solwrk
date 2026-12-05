// Skills: one folder per skill under skills/ in the solWrk folder, each with a SKILL.md.
// The front matter of that file names the skill and declares its parameters; the text
// below it is what the agent is told. A skill is spun as one Claude session in tmux.
//
// Parameter values come from three places, the later winning:
//   the `default` in SKILL.md  <  ~/.config/solwrk/skills.yaml  <  the values of this run
import { existsSync, promises as fs, readdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve, sep } from 'node:path';
import { parse, stringify } from 'yaml';
import { isId } from './ids.js';
import { configDir, ensureDir, repoRoot } from './paths.js';
import type { SkillParam, SkillParamType, SkillValue, SkillValues } from './protocol.js';

export const SKILL_PARAM_TYPES: readonly SkillParamType[] = ['text', 'number', 'bool', 'choice', 'path'];
/** The permission modes a skill may ask for. Skipping permission checks is not among them. */
export const SKILL_PERMISSION_MODES = ['default', 'acceptEdits', 'plan'] as const;
export const SKILL_DIRS = ['workloads', 'solwrk', 'home'] as const;
export type SkillDir = (typeof SKILL_DIRS)[number];

const MAX_BYTES = 256 * 1024;
const MAX_PARAMS = 16;
const MAX_TEXT = 500;
const KEY = /^[a-z][a-z0-9_]{0,31}$/;
const TOOL = /^[A-Za-z][A-Za-z0-9_]*(\([^()\0\n]{1,200}\))?$/;
const MODEL = /^[A-Za-z0-9][A-Za-z0-9._:\[\]-]{0,79}$/;
const DEFAULT_TOOLS = ['Read', 'Grep', 'Glob'];

export class SkillError extends Error {}

export interface Skill {
  id: string;
  name: string;
  description: string;
  params: SkillParam[];
  tools: string[];
  permissionMode: string;
  model: string | null;
  /** Where the session starts: the folder for new workloads, the solWrk folder, or home. */
  dir: SkillDir;
  /** SKILL.md without its front matter. */
  body: string;
  file: string;
  folder: string;
}

/** The folder that holds the skills. Tests point it elsewhere. */
export const skillsDir = (): string => resolve(process.env.SOLWRK_SKILLS_DIR ?? join(repoRoot(), 'skills'));
/** Parameter values saved on this host, per skill. */
export const skillValuesFile = (): string => join(configDir(), 'skills.yaml');
/** The tmux session of a skill. One session per skill. */
export const skillSession = (id: string): string => `skill-${id}`;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Check one value against its parameter. Returns the clean value or throws. */
export function coerceValue(param: SkillParam, value: unknown): SkillValue {
  const bad = (what: string): never => {
    throw new SkillError(`${param.key}: ${what}`);
  };
  if (param.type === 'bool') {
    if (typeof value === 'boolean') return value;
    const text = typeof value === 'string' ? value.trim().toLowerCase() : value;
    if (text === 'true' || text === 'yes' || text === 'on' || text === '1' || text === 1) return true;
    if (text === 'false' || text === 'no' || text === 'off' || text === '0' || text === '' || text === 0) return false;
    return bad('must be true or false');
  }
  if (param.type === 'number') {
    const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
    if (!Number.isFinite(n)) return bad('must be a number');
    if (param.min !== undefined && n < param.min) return bad(`must be at least ${param.min}`);
    if (param.max !== undefined && n > param.max) return bad(`must be at most ${param.max}`);
    return n;
  }
  if (typeof value !== 'string' && typeof value !== 'number') return bad('must be a text');
  const text = String(value).trim();
  if (/[\0\n\r]/.test(text)) return bad('must be one line');
  if (param.type === 'choice') {
    if (!(param.options ?? []).includes(text)) return bad(`must be one of: ${(param.options ?? []).join(', ')}`);
    return text;
  }
  if (param.type === 'path') {
    if (text.length > 1024) return bad('is too long');
    if (text !== '' && text !== '~' && !text.startsWith('~/') && !isAbsolute(text)) return bad('must be a full path, or start with ~/');
    return text;
  }
  if (text.length > MAX_TEXT) return bad(`must be at most ${MAX_TEXT} characters`);
  return text;
}

function parseParam(raw: unknown, where: string, seen: Set<string>): SkillParam {
  if (!isObj(raw)) throw new SkillError(`${where} must be a mapping with a key`);
  const key = raw.key;
  if (typeof key !== 'string' || !KEY.test(key)) throw new SkillError(`${where}.key must be a lowercase word (letters, digits, "_")`);
  if (seen.has(key)) throw new SkillError(`${where}.key "${key}" is used twice`);
  seen.add(key);
  const type = (raw.type ?? 'text') as SkillParamType;
  if (!SKILL_PARAM_TYPES.includes(type)) throw new SkillError(`${where}.type must be one of: ${SKILL_PARAM_TYPES.join(', ')}`);
  const text = (name: string, max: number, fallback: string): string => {
    const v = raw[name];
    if (v === undefined || v === null) return fallback;
    if (typeof v !== 'string' || v.length > max) throw new SkillError(`${where}.${name} must be a text of at most ${max} characters`);
    return v.trim();
  };
  const param: SkillParam = { key, type, label: text('label', 80, key), desc: text('desc', 600, ''), default: '' };
  if (type === 'number') {
    for (const edge of ['min', 'max'] as const) {
      const v = raw[edge];
      if (v === undefined) continue;
      if (typeof v !== 'number' || !Number.isFinite(v)) throw new SkillError(`${where}.${edge} must be a number`);
      param[edge] = v;
    }
  }
  if (type === 'choice') {
    const options = raw.options;
    if (!Array.isArray(options) || options.length === 0 || options.length > 40 || !options.every((o) => typeof o === 'string' && o !== '' && o.length <= 80 && !/[\0\n\r]/.test(o))) {
      throw new SkillError(`${where}.options must be a list of 1 to 40 short texts`);
    }
    param.options = (options as string[]).map((o) => o.trim());
  }
  if (param.min !== undefined && param.max !== undefined && param.min > param.max) throw new SkillError(`${where}.min is above its max`);
  const zero = param.min ?? (param.max !== undefined && param.max < 0 ? param.max : 0);
  const fallback: SkillValue = type === 'bool' ? false : type === 'number' ? zero : type === 'choice' ? param.options![0] : '';
  try {
    param.default = raw.default === undefined || raw.default === null ? fallback : coerceValue(param, raw.default);
  } catch (err) {
    throw new SkillError(`${where}.default: ${(err as Error).message.replace(`${key}: `, '')}`);
  }
  return param;
}

/** Split a SKILL.md into its front matter and its text, and check the front matter. */
export function parseSkill(id: string, text: string, file = 'SKILL.md'): Skill {
  const fail = (what: string): never => {
    throw new SkillError(`${file}: ${what}`);
  };
  const match = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  if (!match) return fail('must start with front matter between two "---" lines');
  let meta: unknown;
  try {
    meta = parse(match[1]);
  } catch (err) {
    return fail(`front matter: ${(err as Error).message.split('\n')[0]}`);
  }
  if (!isObj(meta)) return fail('the front matter must be a mapping');
  const body = text.slice(match[0].length).trim();
  if (body === '') return fail('has no text below the front matter, so the agent would be told nothing');
  if (typeof meta.description !== 'string' || meta.description.trim() === '') return fail('description is missing');
  if (meta.name !== undefined && (typeof meta.name !== 'string' || meta.name.trim() === '' || meta.name.length > 80)) return fail('name must be a short text');

  const rawParams = meta.params ?? [];
  if (!Array.isArray(rawParams) || rawParams.length > MAX_PARAMS) return fail(`params must be a list of at most ${MAX_PARAMS}`);
  const seen = new Set<string>();
  let params: SkillParam[];
  try {
    params = rawParams.map((raw, i) => parseParam(raw, `params[${i}]`, seen));
  } catch (err) {
    return fail((err as Error).message);
  }

  const tools = meta.tools ?? DEFAULT_TOOLS;
  if (!Array.isArray(tools) || tools.length > 40 || !tools.every((t) => typeof t === 'string' && TOOL.test(t))) {
    return fail('tools must be a list of tool names such as Read or Bash(wrk check *)');
  }
  const permissionMode = meta.permission_mode ?? 'default';
  if (typeof permissionMode !== 'string' || !(SKILL_PERMISSION_MODES as readonly string[]).includes(permissionMode)) {
    return fail(`permission_mode must be one of: ${SKILL_PERMISSION_MODES.join(', ')}`);
  }
  const model = meta.model ?? null;
  if (model !== null && (typeof model !== 'string' || !MODEL.test(model))) return fail('model must be a model name');
  const dir = meta.dir ?? 'solwrk';
  if (typeof dir !== 'string' || !(SKILL_DIRS as readonly string[]).includes(dir)) return fail(`dir must be one of: ${SKILL_DIRS.join(', ')}`);

  return {
    id, name: typeof meta.name === 'string' ? meta.name.trim() : id, description: meta.description.trim().replace(/\s+/g, ' '),
    params, tools: tools as string[], permissionMode, model, dir: dir as SkillDir, body, file, folder: '',
  };
}

/** The ids of every skill folder, sorted. Links are not followed. */
export function listSkillIds(): string[] {
  try {
    return readdirSync(skillsDir(), { withFileTypes: true })
      .filter((e) => e.isDirectory() && isId(e.name) && existsSync(join(skillsDir(), e.name, 'SKILL.md')))
      .map((e) => e.name).sort();
  } catch {
    return [];
  }
}

/** Load one skill by id. The id is checked by shape and the file must lie inside skills/. */
export function loadSkill(id: unknown): Skill {
  if (!isId(id)) throw new SkillError('unknown skill');
  const folder = join(skillsDir(), id);
  const file = join(folder, 'SKILL.md');
  let real: string;
  try {
    real = realpathSync(file);
    if (real !== join(realpathSync(skillsDir()), id, 'SKILL.md')) throw new Error('outside');
  } catch {
    throw new SkillError(existsSync(file) ? `${file}: must be a plain file inside skills/, not a link` : `unknown skill "${id}"`);
  }
  const st = statSync(real);
  if (!st.isFile() || st.size > MAX_BYTES) throw new SkillError(`${file}: is not a file of at most ${MAX_BYTES / 1024} kB`);
  return { ...parseSkill(id, readFileSync(real, 'utf8'), file), folder };
}

/**
 * The values of one run: the defaults, then each layer on top. With `strict`, a key the
 * skill does not declare or a wrong value is an error; without it, it is left out.
 */
export function skillValues(skill: Skill, layers: unknown[], strict: boolean): SkillValues {
  const out: SkillValues = {};
  for (const p of skill.params) out[p.key] = p.default;
  for (const layer of layers) {
    if (layer === undefined || layer === null) continue;
    if (!isObj(layer)) {
      if (strict) throw new SkillError('the values must be a mapping of parameter keys');
      continue;
    }
    for (const [key, value] of Object.entries(layer)) {
      const param = skill.params.find((p) => p.key === key);
      try {
        if (!param) throw new SkillError(`${key}: is not a parameter of ${skill.id}` + (skill.params.length ? ` (parameters: ${skill.params.map((p) => p.key).join(', ')})` : ''));
        out[key] = coerceValue(param, value);
      } catch (err) {
        if (strict) throw err;
      }
    }
  }
  // The values travel to the pane through tmux, which limits the length of a command.
  if (strict && JSON.stringify(out).length > 6000) throw new SkillError('the values are too long together (at most about 6000 characters)');
  return out;
}

/** Everything saved in skills.yaml, as read. A missing or broken file is empty. */
function readSaved(): Record<string, unknown> {
  try {
    const raw: unknown = parse(readFileSync(skillValuesFile(), 'utf8'));
    return isObj(raw) ? raw : {};
  } catch {
    return {};
  }
}

/** The values saved on this host for one skill (unchecked). */
export const savedSkillValues = (id: string): unknown => readSaved()[id];

/** Save the values of one skill. Only what differs from the defaults is written. */
export function saveSkillValues(skill: Skill, values: SkillValues): void {
  const all = readSaved();
  const kept: SkillValues = {};
  for (const p of skill.params) if (values[p.key] !== undefined && values[p.key] !== p.default) kept[p.key] = values[p.key];
  if (Object.keys(kept).length > 0) all[skill.id] = kept;
  else delete all[skill.id];
  const file = skillValuesFile();
  ensureDir(configDir());
  const head = '# Parameter values saved from the Skills view, per skill. Only values that differ from\n# the defaults in the SKILL.md are kept. Written by solWrk; comments here do not survive.\n';
  const tmp = `${file}.${randomBytes(6).toString('hex')}.tmp`;
  writeFileSync(tmp, head + (Object.keys(all).length ? stringify(all) : '{}\n'), { mode: 0o600 });
  renameSync(tmp, file);
}

const expand = (path: string): string => resolve(path === '~' || path.startsWith('~/') ? join(homedir(), path.slice(1)) : path);

export interface SkillLaunch { argv: string[]; cwd: string }

/** The `path` parameter that says where a `dir: workloads` skill saves what it makes. Set, its session starts there. */
export const SAVE_FOLDER_PARAM = 'folder';

/**
 * The command a skill's pane runs and the folder it runs in. The SKILL.md text is added to
 * the system prompt as it is; the parameter values and the places of this installation
 * travel in the first message, so the text needs no template variables.
 */
export async function skillLaunch(skill: Skill, values: SkillValues, workloadsDir: string, env: NodeJS.ProcessEnv = process.env): Promise<SkillLaunch> {
  const root = repoRoot();
  // A skill that makes a workload starts where the workload is to be saved: its `folder`
  // parameter when that names a folder that exists, the folder for new workloads otherwise.
  const target = skill.params.some((p) => p.key === SAVE_FOLDER_PARAM && p.type === 'path') ? values[SAVE_FOLDER_PARAM] : '';
  const saveIn = skill.dir === 'workloads' && typeof target === 'string' && target !== '' && (await fs.stat(expand(target)).catch(() => null))?.isDirectory()
    ? expand(target) : null;
  const cwd = saveIn ?? (skill.dir === 'workloads' ? workloadsDir : skill.dir === 'home' ? homedir() : root);
  // The agent works in `cwd`, and in a folder given as a parameter when that exists.
  // These it may only read: a rule per folder, not --add-dir, which would also let it edit them.
  const readOnly = [join(root, 'help'), join(root, 'runner', 'roles'), skill.folder].map((d) => `Read(/${d}/**)`);
  const dirs = new Set<string>();
  for (const p of skill.params) {
    const v = values[p.key];
    if (p.type !== 'path' || typeof v !== 'string' || v === '') continue;
    const st = await fs.stat(expand(v)).catch(() => null);
    if (st?.isDirectory()) dirs.add(expand(v));
  }
  const inside = (dir: string): boolean => dir === cwd || dir.startsWith(cwd + sep);
  const shown = (v: SkillValue): string => (typeof v === 'string' ? (v === '' ? '(not set)' : v) : String(v));
  const first = [
    `Run the "${skill.name}" skill now, as your skill instructions describe.`,
    '',
    ...(skill.params.length > 0
      ? ['Parameters set by the operator before the start ("(not set)" means: not decided yet):', ...skill.params.map((p) => `- ${p.key}: ${shown(values[p.key])}`), '']
      : []),
    'This solWrk installation:',
    `- solWrk folder: ${root}`,
    `- folder for new workloads: ${workloadsDir}`,
    `- manual: ${join(root, 'help')} (the workload file is described in ${join(root, 'help', 'reference', 'workload-file.md')})`,
    `- role library (the builtin: prompts): ${join(root, 'runner', 'roles')}`,
    '- the `wrk` command is on PATH',
  ].join('\n');
  const system =
    `You are running the solWrk skill "${skill.name}" for the operator, in a terminal panel of the solWrk cockpit. ` +
    'The operator reads and answers in this terminal. Your skill instructions follow.\n\n' + skill.body;
  const argv = [
    env.SOLWRK_CLAUDE || 'claude',
    '--name', skillSession(skill.id),
    '--permission-mode', skill.permissionMode,
    '--allowedTools', ...skill.tools, ...readOnly,
  ];
  const extra = [...dirs].filter((d) => !inside(d) && existsSync(d));
  if (extra.length > 0) argv.push('--add-dir', ...extra);
  argv.push('--append-system-prompt', system);
  if (skill.model) argv.push('--model', skill.model);
  argv.push(first);
  return { argv, cwd };
}
