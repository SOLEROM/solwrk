// workload.yaml: load, validate (errors name the file and line), and expand fronts into roles.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { LineCounter, parseDocument, isMap, isSeq, type Document } from 'yaml';
import { hookSettings } from './activity.js';
import { FRONT_ID, isId } from './ids.js';
import { OUTPUT_LOG } from './loglimits.js';
import { MODEL_SOURCES, type ModelSource } from './models.js';
import { roleLibraryDir } from './paths.js';
import { MANAGER_ROLE } from './failure.js';
import { render, type TemplateVars } from './template.js';

export type RoleKind = 'claude' | 'shell';
export const PRESET_LAYOUTS = ['mgr-wide', 'grid', 'all', 'knowledge'] as const;
export type PresetLayout = (typeof PRESET_LAYOUTS)[number];

export interface RoleSpec {
  /** Role id as shown and addressed: `mgr`, `wrk-ingest`, `logs`. */
  id: string;
  /** The id written in the spec (`wrk` for `wrk-ingest`). */
  base: string;
  front: string | null;
  kind: RoleKind;
  /** The agent's `--name`: name_prefix + id. Equal to id for shell roles. */
  name: string;
  prompt: string | null;
  boot: string | null;
  tools: string[];
  /** Tools the role cannot use at all (`--disallowedTools`). Empty: none is taken away. */
  disallowedTools: string[];
  permissionMode: string;
  model: string | null;
  command: string | null;
  /** The command that starts Claude for this role only (`claude_command` on the role). Null: the workload's. */
  claudeCommand: string | null;
  pin: boolean;
  defaultUp: boolean;
  /** How the role's terminal panel looks in the cockpit. Null: the cockpit's own look. */
  titleSide: 'left' | 'right';
  titleColor: string | null;
  borderColor: string | null;
  borderWidth: number | null;
  bgcolor: string | null;
}

export interface BoardSpec {
  file: string;
  rel: string;
  fields: string[];
  statusEnum: string[];
  frontField: string;
  columns: string[];
  /**
   * `board.fenced: true`: tasks change state only through checked operations (`wrk claim`,
   * `wrk complete`, …), see shared/src/boardops.ts. It is what the file asks for; a ledger
   * is fenced from its `init` row on (`wrk board init`, or the first `wrk up`).
   */
  fenced: boolean;
}

/** How the loop asks whether to go on, and how it ends. The defaults of `loop:`. */
export const LOOP = { maxIterations: 20, iterationsCap: 1000, maxMinutes: 120, minutesCap: 10080, untilMax: 2000 } as const;
export const LOOP_ON_DONE = ['leave', 'down'] as const;
export type LoopOnDone = (typeof LOOP_ON_DONE)[number];

/**
 * `loop:` — run the team as a loop with nobody at the terminals (`wrk loop`,
 * runner/src/loop.ts): while the goal is not reached and the whole team is idle, `role`
 * gets one more turn.
 */
export interface LoopSpec {
  /** The Claude role that is fed: a role id after the fronts are expanded. */
  role: string;
  /** The text of the turn: inline text or a file beside the workload file. Null: the built-in line. */
  prompt: string | null;
  /** A shell command, run in `root` while the team is idle; status 0 means the goal is reached. Null: the board alone decides. */
  until: string | null;
  maxIterations: number;
  maxMinutes: number;
  /** Restart `role` before each turn, so that every iteration starts with an empty context. */
  freshContext: boolean;
  /** What happens to the team when the goal is reached. */
  onDone: LoopOnDone;
}

export interface Workload {
  name: string;
  /** Workspace group key (`base`): workloads with the same one are shown as a group that shares the board, the state folders and the root. Defaults to `name`. */
  base: string;
  file: string;
  root: string;
  namePrefix: string;
  /** Start Claude roles with the hooks that report working / idle / needs you. */
  activityHooks: boolean;
  /**
   * Set when the workload asks for the per-role output log (`output_log: true`): everything a
   * role prints is also written to a file in the state folder. `maxKb` is the limit per role.
   */
  outputLog: { maxKb: number } | null;
  /** Where the Claude roles find their model (`defaults.model_source`). Null: the app setting decides. */
  modelSource: ModelSource | null;
  /** The command that starts Claude for every role of this workload (`claude_command`). Null: fall back to `SOLWRK_CLAUDE` or `claude`. */
  claudeCommand: string | null;
  board: BoardSpec | null;
  /** Null: the workload is not run as a loop. */
  loop: LoopSpec | null;
  state: Record<string, { rel: string; abs: string }>;
  roles: RoleSpec[];
  fronts: string[];
  presets: { name: string; layout: PresetLayout }[];
}

export class SpecError extends Error {}

const TOP_KEYS = ['name', 'base', 'root', 'name_prefix', 'activity_hooks', 'output_log', 'output_log_max_kb', 'claude_command', 'defaults', 'board', 'loop', 'state', 'roles', 'presets'];
const CLAUDE_COMMAND = /^[A-Za-z0-9./][A-Za-z0-9._/+-]{0,127}$/;
const DEFAULT_KEYS = ['kind', 'permission_mode', 'tools', 'disallowed_tools', 'model_source', 'model'];
const LOOP_KEYS = ['role', 'prompt', 'until', 'max_iterations', 'max_minutes', 'fresh_context', 'on_done'];
const BOARD_KEYS = ['file', 'fields', 'status_enum', 'front_field', 'columns', 'fenced'];
/** Fields a fenced board has besides the declared ones: the operations set them, or read them as the retry policy. */
export const FENCED_FIELDS = ['attempt', 'instance', 'claimed_by', 'claimed_ts', 'error', 'idempotent', 'max_attempts'];
const ROLE_KEYS = [
  'id', 'kind', 'prompt', 'boot', 'tools', 'disallowed_tools', 'permission_mode', 'model', 'command', 'claude_command', 'pin',
  'title_side', 'title_color', 'border_color', 'border_width', 'bgcolor',
  'fronts', 'default_up',
];
const PRESET_KEYS = ['name', 'layout'];

const DEFAULT_FIELDS = [
  'id', 'title', 'objective', 'target', 'status', 'owner', 'priority', 'depends_on',
  'acceptance', 'why', 'result', 'ts',
];
const DEFAULT_STATUS = ['open', 'claimed', 'blocked', 'done', 'dropped'];
const DEFAULT_COLUMNS = ['status', 'priority', 'target', 'objective', 'id', 'title'];
const DEFAULT_TOOLS = ['Bash', 'Read', 'Write', 'Edit', 'Grep', 'Glob'];
/**
 * Taken away unless the file says otherwise: a role that starts subagents of its own does work
 * that no pane, board row or activity mark shows. The roles are the team.
 */
export const DEFAULT_DISALLOWED_TOOLS = ['Agent'];
/** A tool name, with an optional rule in brackets. A `*` in the name is Claude's own pattern: `mcp__*` is every MCP tool. */
const TOOL = /^[A-Za-z][A-Za-z0-9_*]*(\([^)]*\))?$/;
/** A color of a role's panel: `#rgb` or `#rrggbb`. It goes into the page's styles, so nothing else passes. */
export const HEX_COLOR = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
const MODE = /^[A-Za-z][A-Za-z0-9_-]*$/;

type Path = (string | number)[];

class Checker {
  constructor(
    private readonly file: string,
    private readonly doc: Document,
    private readonly lines: LineCounter,
  ) {}

  fail(path: Path, message: string): never {
    const node = this.doc.getIn(path, true) as { range?: [number, number, number] } | undefined;
    let where = this.file;
    for (let p = path; !node?.range && p.length > 0; p = p.slice(0, -1)) {
      const parent = this.doc.getIn(p.slice(0, -1), true) as typeof node;
      if (parent?.range) {
        where += `:${this.lines.linePos(parent.range[0]).line}`;
        break;
      }
    }
    if (node?.range) where += `:${this.lines.linePos(node.range[0]).line}`;
    const label = path.map((p) => (typeof p === 'number' ? `[${p}]` : `.${p}`)).join('').replace(/^\./, '');
    throw new SpecError(`${where}: ${label ? label + ' ' : ''}${message}`);
  }

  keys(path: Path, value: unknown, allowed: string[]): Record<string, unknown> {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      this.fail(path, 'must be a mapping');
    }
    for (const key of Object.keys(value as object)) {
      if (!allowed.includes(key)) {
        this.fail([...path, key], `is not a known key (allowed: ${allowed.join(', ')})`);
      }
    }
    return value as Record<string, unknown>;
  }

  str(path: Path, value: unknown, fallback?: string): string {
    if (value === undefined && fallback !== undefined) return fallback;
    if (typeof value !== 'string' || value === '') this.fail(path, 'must be a non-empty string');
    return value;
  }

  id(path: Path, value: unknown): string {
    if (!isId(value)) this.fail(path, 'must be an id: letters, digits, "-" and "_", at most 40 characters');
    return value;
  }

  bool(path: Path, value: unknown, fallback: boolean): boolean {
    if (value === undefined) return fallback;
    if (typeof value !== 'boolean') this.fail(path, 'must be true or false');
    return value;
  }

  int(path: Path, value: unknown, fallback: number, min: number, max: number): number {
    if (value === undefined) return fallback;
    if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
      this.fail(path, `must be a whole number from ${min} to ${max}`);
    }
    return value;
  }

  list(path: Path, value: unknown, fallback: string[], pattern?: RegExp, what = 'string'): string[] {
    if (value === undefined) return fallback;
    if (!Array.isArray(value)) this.fail(path, 'must be a list');
    return value.map((item, i) => {
      if (typeof item !== 'string' || item === '' || (pattern && !pattern.test(item))) {
        this.fail([...path, i], `must be a ${what}`);
      }
      return item;
    });
  }

  oneOf<T extends string>(path: Path, value: unknown, allowed: readonly T[], fallback?: T): T {
    if (value === undefined && fallback !== undefined) return fallback;
    if (typeof value !== 'string' || !allowed.includes(value as T)) {
      this.fail(path, `must be one of: ${allowed.join(', ')}`);
    }
    return value as T;
  }
}

/** A path inside the workload root. Absolute paths and `..` escapes are refused. */
function inside(root: string, rel: string): string | null {
  if (isAbsolute(rel)) return null;
  const abs = resolve(root, rel);
  return abs === root || abs.startsWith(root + '/') ? abs : null;
}

export function loadWorkload(file: string): Workload {
  const abs = resolve(file);
  let text: string;
  try {
    text = readFileSync(abs, 'utf8');
  } catch (err) {
    throw new SpecError(`${abs}: cannot read (${(err as NodeJS.ErrnoException).code ?? err})`);
  }
  return parseWorkload(text, abs);
}

export function parseWorkload(text: string, file: string): Workload {
  const lines = new LineCounter();
  const doc = parseDocument(text, { lineCounter: lines, prettyErrors: true });
  if (doc.errors.length > 0) {
    const e = doc.errors[0];
    throw new SpecError(`${file}:${e.linePos?.[0].line ?? 1}: ${e.message.split('\n')[0]}`);
  }
  const c = new Checker(file, doc, lines);
  if (!isMap(doc.contents)) throw new SpecError(`${file}:1: the workload file must be a mapping`);
  const top = c.keys([], doc.toJS(), TOP_KEYS);

  const name = c.id(['name'], top.name);
  const base = top.base === undefined || top.base === null ? name : c.id(['base'], top.base);
  const root = resolve(dirname(file), c.str(['root'], top.root, '.'));
  // tmux reads an argument that ends in ";" as a command separator
  if (/;\s*$/.test(file) || /;\s*$/.test(root)) c.fail(['root'], 'the workload file path and root must not end in ";"');
  const namePrefix = top.name_prefix === undefined || top.name_prefix === '' ? '' : String(top.name_prefix);
  if (namePrefix !== '' && !/^[A-Za-z0-9][A-Za-z0-9_-]{0,15}$/.test(namePrefix)) {
    c.fail(['name_prefix'], 'must be up to 16 letters, digits, "-" or "_"');
  }
  const activityHooks = c.bool(['activity_hooks'], top.activity_hooks, false);
  // The limit is checked also while the log is off, so that turning it on cannot fail on it.
  const logMaxKb = c.int(['output_log_max_kb'], top.output_log_max_kb, OUTPUT_LOG.defKb, OUTPUT_LOG.minKb, OUTPUT_LOG.maxKb);
  const outputLog = c.bool(['output_log'], top.output_log, false) ? { maxKb: logMaxKb } : null;
  const claudeCommandAt = (path: Path, value: unknown): string | null => {
    if (value === undefined || value === null) return null;
    const command = c.str(path, value);
    if (!CLAUDE_COMMAND.test(command)) c.fail(path, 'must be a command name or path (letters, digits, "." "_" "/" "+" "-")');
    return command;
  };
  const claudeCommand = claudeCommandAt(['claude_command'], top.claude_command);

  const d = top.defaults === undefined ? {} : c.keys(['defaults'], top.defaults, DEFAULT_KEYS);
  const defKind = c.oneOf<RoleKind>(['defaults', 'kind'], d.kind, ['claude', 'shell'], 'claude');
  const defMode = c.str(['defaults', 'permission_mode'], d.permission_mode, 'acceptEdits');
  if (!MODE.test(defMode)) c.fail(['defaults', 'permission_mode'], 'is not a permission mode name');
  const defTools = c.list(['defaults', 'tools'], d.tools, DEFAULT_TOOLS, TOOL, 'tool name');
  const defDisallowed = c.list(['defaults', 'disallowed_tools'], d.disallowed_tools, DEFAULT_DISALLOWED_TOOLS, TOOL, 'tool name');
  const modelSource = d.model_source === undefined || d.model_source === null ? null : c.oneOf<ModelSource>(['defaults', 'model_source'], d.model_source, MODEL_SOURCES);
  const defModel = d.model === undefined || d.model === null ? null : c.str(['defaults', 'model'], d.model);

  let board: BoardSpec | null = null;
  if (top.board !== undefined && top.board !== null) {
    const b = c.keys(['board'], top.board, BOARD_KEYS);
    const rel = c.str(['board', 'file'], b.file);
    const boardAbs = inside(root, rel) ?? c.fail(['board', 'file'], 'must be a relative path inside root');
    const fields = c.list(['board', 'fields'], b.fields, DEFAULT_FIELDS);
    const statusEnum = c.list(['board', 'status_enum'], b.status_enum, DEFAULT_STATUS);
    for (const need of ['open', 'done']) {
      if (!statusEnum.includes(need)) c.fail(['board', 'status_enum'], `must include "${need}" (used by \`wrk next\`)`);
    }
    const fenced = c.bool(['board', 'fenced'], b.fenced, false);
    if (fenced) {
      for (const need of DEFAULT_STATUS) {
        if (!statusEnum.includes(need)) c.fail(['board', 'status_enum'], `must include "${need}" on a fenced board`);
      }
      if (!activityHooks) c.fail(['board', 'fenced'], 'needs `activity_hooks: true`: a fenced board is recovered from what the roles\' hooks report');
    }
    board = {
      file: boardAbs,
      rel,
      fields: fenced ? [...fields, ...FENCED_FIELDS.filter((f) => !fields.includes(f))] : fields,
      statusEnum,
      fenced,
      frontField: c.str(['board', 'front_field'], b.front_field, 'target'),
      columns: c.list(['board', 'columns'], b.columns, DEFAULT_COLUMNS),
    };
  }

  const state: Workload['state'] = {};
  if (top.state !== undefined && top.state !== null) {
    if (typeof top.state !== 'object' || Array.isArray(top.state)) c.fail(['state'], 'must be a mapping');
    for (const [key, value] of Object.entries(top.state as object)) {
      if (!/^[a-z][a-z0-9_]{0,23}$/.test(key)) c.fail(['state', key], 'key must be a short lowercase word');
      const rel = c.str(['state', key], value);
      const stateAbs = inside(root, rel) ?? c.fail(['state', key], 'must be a relative path inside root');
      state[key] = { rel, abs: stateAbs };
    }
  }

  if (!Array.isArray(top.roles) || top.roles.length === 0 || !isSeq(doc.get('roles', true))) {
    c.fail(['roles'], 'must be a non-empty list');
  }
  const roles: RoleSpec[] = [];
  const fronts: string[] = [];
  (top.roles as unknown[]).forEach((raw, i) => {
    const p: Path = ['roles', i];
    const r = c.keys(p, raw, ROLE_KEYS);
    const base = c.id([...p, 'id'], r.id);
    const kind = c.oneOf<RoleKind>([...p, 'kind'], r.kind, ['claude', 'shell'], defKind);
    const pin = c.bool([...p, 'pin'], r.pin, false);
    const color = (key: string): string | null => {
      if (r[key] === undefined || r[key] === null) return null;
      const value = c.str([...p, key], r[key]);
      if (!HEX_COLOR.test(value)) c.fail([...p, key], 'must be a hex color like "#58a6ff"');
      return value;
    };
    const titleSide = c.oneOf<'left' | 'right'>([...p, 'title_side'], r.title_side, ['left', 'right'], 'right');
    const titleColor = color('title_color');
    const borderColor = color('border_color');
    const borderWidth = r.border_width === undefined || r.border_width === null ? null : c.int([...p, 'border_width'], r.border_width, 1, 0, 5);
    const bgcolor = color('bgcolor');
    const tools = c.list([...p, 'tools'], r.tools, defTools, TOOL, 'tool name');
    const disallowedTools = c.list([...p, 'disallowed_tools'], r.disallowed_tools, defDisallowed, TOOL, 'tool name');
    const mode = c.str([...p, 'permission_mode'], r.permission_mode, defMode);
    if (!MODE.test(mode)) c.fail([...p, 'permission_mode'], 'is not a permission mode name');
    const model = r.model === undefined ? defModel : r.model === null ? null : c.str([...p, 'model'], r.model);
    const command = r.command === undefined ? null : c.str([...p, 'command'], r.command);
    const roleClaudeCommand = claudeCommandAt([...p, 'claude_command'], r.claude_command);
    const prompt = r.prompt === undefined ? null : c.str([...p, 'prompt'], r.prompt);
    const boot = r.boot === undefined ? null : c.str([...p, 'boot'], r.boot);
    if (kind === 'shell') {
      for (const key of ['prompt', 'boot', 'tools', 'disallowed_tools', 'permission_mode', 'model', 'claude_command']) {
        if (r[key] !== undefined) c.fail([...p, key], 'does not apply to a shell role');
      }
    } else {
      if (command !== null) c.fail([...p, 'command'], 'applies to shell roles only (kind: shell)');
      if (prompt === null) c.fail(p, 'needs a prompt (for example `prompt: builtin:worker`)');
    }
    const roleFronts = c.list([...p, 'fronts'], r.fronts, [], FRONT_ID, 'front id');
    const common = { base, kind, prompt, boot, tools, disallowedTools, permissionMode: mode, model, command, claudeCommand: roleClaudeCommand, pin, titleSide, titleColor, borderColor, borderWidth, bgcolor };
    if (roleFronts.length === 0) {
      if (r.fronts !== undefined) c.fail([...p, 'fronts'], 'must not be empty');
      const defaultUp = c.bool([...p, 'default_up'], r.default_up, true);
      roles.push({ ...common, id: base, front: null, name: kind === 'claude' ? namePrefix + base : base, defaultUp });
      return;
    }
    const up = c.list([...p, 'default_up'], r.default_up, roleFronts);
    up.forEach((f, j) => {
      if (!roleFronts.includes(f)) c.fail([...p, 'default_up', j], 'is not one of this role\'s fronts');
    });
    for (const front of roleFronts) {
      const id = `${base}-${front}`;
      if (!isId(id)) c.fail([...p, 'fronts'], `makes a role id that is too long: ${id}`);
      if (!fronts.includes(front)) fronts.push(front);
      roles.push({
        ...common, id, front, name: kind === 'claude' ? namePrefix + id : id, defaultUp: up.includes(front),
      });
    }
  });
  const seen = new Set<string>();
  for (const role of roles) {
    if (seen.has(role.id)) c.fail(['roles'], `defines the role id "${role.id}" twice`);
    seen.add(role.id);
  }
  const modes = new Set(roles.filter((r) => r.kind === 'claude').map((r) => r.permissionMode));
  if (modes.size > 1) {
    c.fail(['roles'], `mixes permission modes (${[...modes].join(', ')}); peers only wake each other inside one class`);
  }

  let loop: LoopSpec | null = null;
  if (top.loop !== undefined && top.loop !== null) {
    const l = c.keys(['loop'], top.loop, LOOP_KEYS);
    if (!activityHooks) c.fail(['loop'], 'needs `activity_hooks: true`: the loop reads from the roles\' hooks whether the team is idle');
    const roleId = c.str(['loop', 'role'], l.role, MANAGER_ROLE);
    const agents = roles.filter((r) => r.kind === 'claude').map((r) => r.id).join(', ') || 'none';
    const target = roles.find((r) => r.id === roleId) ?? c.fail(l.role === undefined ? ['loop'] : ['loop', 'role'], `names the role "${roleId}", which this workload does not have (Claude roles: ${agents})`);
    if (target.kind !== 'claude') c.fail(['loop', 'role'], `must be a Claude role; ${roleId} is a shell (Claude roles: ${agents})`);
    const until = l.until === undefined || l.until === null ? null : c.str(['loop', 'until'], l.until);
    if (until !== null && (until.length > LOOP.untilMax || /[\n\r]/.test(until))) c.fail(['loop', 'until'], `must be one line of at most ${LOOP.untilMax} characters (put a longer check in a script)`);
    if (until === null && board === null) c.fail(['loop'], 'needs a goal: a `board` (the loop ends when no task is open or claimed), or `until` (a command that exits 0 when the goal is reached)');
    loop = {
      role: roleId,
      prompt: l.prompt === undefined || l.prompt === null ? null : c.str(['loop', 'prompt'], l.prompt),
      until,
      maxIterations: c.int(['loop', 'max_iterations'], l.max_iterations, LOOP.maxIterations, 1, LOOP.iterationsCap),
      maxMinutes: c.int(['loop', 'max_minutes'], l.max_minutes, LOOP.maxMinutes, 1, LOOP.minutesCap),
      freshContext: c.bool(['loop', 'fresh_context'], l.fresh_context, false),
      onDone: c.oneOf<LoopOnDone>(['loop', 'on_done'], l.on_done, LOOP_ON_DONE, 'leave'),
    };
  }

  const presets: Workload['presets'] = [];
  if (top.presets !== undefined) {
    if (!Array.isArray(top.presets)) c.fail(['presets'], 'must be a list');
    (top.presets as unknown[]).forEach((raw, i) => {
      const pr = c.keys(['presets', i], raw, PRESET_KEYS);
      presets.push({
        name: c.str(['presets', i, 'name'], pr.name),
        layout: c.oneOf(['presets', i, 'layout'], pr.layout, PRESET_LAYOUTS),
      });
    });
  }

  const workload: Workload = { name, base, file, root, namePrefix, activityHooks, outputLog, modelSource, claudeCommand, board, loop, state, roles, fronts, presets };
  // Resolve every prompt and boot reference now, so a bad reference fails at load, not in a pane.
  for (const role of roles) {
    if (role.kind !== 'claude') continue;
    const i = (top.roles as { id: string }[]).findIndex((r) => r.id === role.base);
    try {
      renderRole(workload, role);
    } catch (err) {
      c.fail(['roles', i], (err as Error).message);
    }
  }
  if (loop) {
    try {
      loopPrompt(workload, { iteration: 1, reason: 'a check of this file' });
    } catch (err) {
      c.fail(['loop', 'prompt'], (err as Error).message);
    }
  }
  return workload;
}

/** The mark every line of the loop begins with, so that a prompt can name it: it is the runner, not a person. */
export const LOOP_MARK = '[wrk loop]';
const LOOP_PROMPT =
  'iteration {{iteration}} of {{max_iterations}}: the goal is not reached yet ({{reason}}). This line is from the runner. ' +
  'Nobody is at this terminal and nobody will answer: do not wait for a human and do not ask one. ' +
  'Run `wrk status`, then go on with the work until the goal is reached. Decide open questions yourself and record why.';
const LOOP_PROMPT_MAX = 1500;

/**
 * The one line typed into the loop role's pane for an iteration. The variables of the
 * role's own prompt, and `{{iteration}}`, `{{max_iterations}}`, `{{reason}}` (why the goal
 * is not reached). It is typed into a terminal, so it is one line without control characters.
 */
export function loopPrompt(workload: Workload, at: { iteration: number; reason: string }): string {
  const loop = workload.loop;
  const role = workload.roles.find((r) => r.id === loop?.role);
  if (!loop || !role) throw new Error(`workload ${workload.name} declares no loop`);
  if (loop.prompt?.startsWith('builtin:')) throw new Error('takes text or a file path; leave it out for the built-in line');
  const text = loop.prompt === null ? LOOP_PROMPT : readRef(workload, loop.prompt, '', '', true);
  const vars = { ...templateVars(workload, role), iteration: String(at.iteration), max_iterations: String(loop.maxIterations), reason: at.reason };
  const flat = render(text, vars, 'loop prompt').replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').replace(/\s+/g, ' ').trim();
  if (flat === '') throw new Error('is empty');
  const line = `${LOOP_MARK} ${flat}`;
  return line.length <= LOOP_PROMPT_MAX ? line : `${line.slice(0, LOOP_PROMPT_MAX - 1).trimEnd()}…`;
}

export function templateVars(workload: Workload, role: RoleSpec): TemplateVars {
  const nameOf = (id: string): string => workload.roles.find((r) => r.id === id)?.name ?? workload.namePrefix + id;
  const agents = workload.roles.filter((r) => r.kind === 'claude');
  const vars: TemplateVars = {
    workload: workload.name,
    base: workload.base,
    role: role.id,
    name: role.name,
    front: role.front ?? '',
    fronts: workload.fronts.join(', '),
    mgr: nameOf('mgr'),
    scribe: nameOf('scribe'),
    ask: nameOf('ask'),
    workers: agents.filter((r) => r.front !== null).map((r) => r.name).join(', '),
    team: agents.map((r) => r.name).join(', '),
    board_file: workload.board?.rel ?? '(this workload has no board)',
    front_field: workload.board?.frontField ?? 'target',
    board_fields: workload.board?.fields.join(' ') ?? '',
    status_enum: workload.board?.statusEnum.join(' · ') ?? '',
  };
  for (const [key, value] of Object.entries(workload.state)) vars[key] = value.rel;
  return vars;
}

function readRef(workload: Workload, ref: string, sub: string, ext: string, inlineOk: boolean): string {
  if (ref.startsWith('builtin:')) {
    const id = ref.slice('builtin:'.length);
    const file = join(roleLibraryDir(), sub, `${id}${ext}`);
    if (!isId(id) || !existsSync(file)) throw new Error(`"${ref}" is not in the role library`);
    // A fenced board has its own wording of a library text where the commands differ.
    const fenced = join(roleLibraryDir(), sub, `${id}.fenced${ext}`);
    return readFileSync(workload.board?.fenced && existsSync(fenced) ? fenced : file, 'utf8');
  }
  const looksLikePath = !/\s/.test(ref);
  if (looksLikePath) {
    const file = resolve(dirname(workload.file), ref);
    if (existsSync(file)) return readFileSync(file, 'utf8');
    if (!inlineOk) throw new Error(`prompt file not found: ${ref}`);
  } else if (!inlineOk) {
    throw new Error('prompt must be `builtin:<name>` or a file path');
  }
  return ref;
}

/** Where a prompt or boot reference leads: the role library, a file beside the workload file, or the text itself. */
export function refSource(workload: Workload, ref: string): 'builtin' | 'file' | 'inline' {
  if (ref.startsWith('builtin:')) return 'builtin';
  return !/\s/.test(ref) && existsSync(resolve(dirname(workload.file), ref)) ? 'file' : 'inline';
}

/** The rendered system prompt and boot turn of a Claude role. */
export function renderRole(workload: Workload, role: RoleSpec): { prompt: string; boot: string | null } {
  const vars = templateVars(workload, role);
  const prompt = render(readRef(workload, role.prompt ?? '', '', '.md', false), vars, `role ${role.id} prompt`);
  const boot =
    role.boot === null ? null : render(readRef(workload, role.boot, 'boot', '.txt', true), vars, `role ${role.id} boot`);
  return { prompt: prompt.trim(), boot: boot === null ? null : boot.trim() };
}

/**
 * The argv a pane runs for a role. No shell is involved for Claude roles. `model` is the
 * model the role starts with when that is not simply the role's own (see `chooseModel`).
 */
export function launchArgv(workload: Workload, role: RoleSpec, env: NodeJS.ProcessEnv = process.env, model: string | null = role.model): string[] {
  if (role.kind === 'shell') {
    // A login shell rebuilds PATH from the profile, so `wrk` is put back in front afterwards.
    const shell = env.SHELL || '/bin/sh';
    const path = 'PATH="${WRK_BIN:+$WRK_BIN:}$PATH"; export PATH; ';
    return [shell, '-lc', path + (role.command ?? 'exec "$SHELL" -i')];
  }
  const { prompt, boot } = renderRole(workload, role);
  const argv = [
    role.claudeCommand || workload.claudeCommand || env.SOLWRK_CLAUDE || 'claude',
    '--name', role.name,
    '--permission-mode', role.permissionMode,
    '--allowedTools', ...role.tools,
    // Allowed tools are only not asked about; a tool is out of reach only when it is named here.
    ...(role.disallowedTools.length > 0 ? ['--disallowedTools', ...role.disallowedTools] : []),
    '--append-system-prompt', prompt,
  ];
  // Hooks only: the settings files of the user and the project still apply.
  if (workload.activityHooks) argv.push('--settings', JSON.stringify(hookSettings()));
  if (model) argv.push('--model', model);
  if (boot) argv.push(boot);
  return argv;
}
