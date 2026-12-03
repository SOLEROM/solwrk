// Wire types shared by the backend and the frontend. Types only: the frontend imports this
// file without pulling any Node code into the browser bundle.
export type Runtime = 'up' | 'exited' | 'missing';
/**
 * What a running role is doing. `working` and `idle` come from Claude's own hooks (a workload
 * with `activity_hooks: true`). `active` and `quiet` are the fallback, read from terminal
 * output: `active` means the pane printed something in the last few seconds.
 */
export type Activity = 'working' | 'idle' | 'active' | 'quiet' | 'unknown';
export type PresetLayout = 'mgr-wide' | 'grid' | 'all' | 'knowledge';

export interface RoleView {
  id: string;
  name: string;
  kind: 'claude' | 'shell';
  front: string | null;
  pin: boolean;
  defaultUp: boolean;
  runtime: Runtime;
  exitStatus: number | null;
  /** While the role is up: when its process was started (a restart moves it), in ms since 1970. Null if not up, or if the wrk that started it did not record the time. */
  startedAt: number | null;
  /** Once the role exited: when, in ms since 1970, as tmux reports it. Otherwise null. */
  exitedAt: number | null;
  /** tmux clients attached to the role's session, from any terminal or cockpit. */
  clients: number;
  activity: Activity;
  /** Set while a Claude role waits for you (a permission, an approval, a choice): the question on its screen. */
  attention: string | null;
  /**
   * Set from the turn an API error ended until the role's next turn starts: the error in
   * words, with whether the manager was told. It is not a question to the user: `attention`
   * stays as the screen and the hooks give it.
   */
  failure: string | null;
  /** True while everything the role prints is also written to its output log (tmux pipes the pane). */
  logging: boolean;
  /** True when the role has an output log on disk, from this run or an earlier one. */
  hasLog: boolean;
  terminalId: string;
  /** The look of the role's terminal panel, from the workload file. Null: the cockpit's own. */
  titleSide: 'left' | 'right';
  titleColor: string | null;
  borderColor: string | null;
  borderWidth: number | null;
  bgcolor: string | null;
}

export interface WorkloadView {
  id: string;
  /** Workspace group key: workloads with the same `base` share the board, state folders and working directory. Equal to `id` when no group. */
  base: string;
  /** The ids of the other workloads in the same workspace group (same `base`). Empty when solo. */
  siblings: string[];
  file: string;
  root: string;
  error: string | null;
  roles: RoleView[];
  presets: { name: string; layout: PresetLayout }[];
  board: { rel: string } | null;
  state: { key: string; rel: string }[];
  /** Set when the workload file asks for the output log (`output_log: true`): roles started from now on are logged, up to `maxKb` each. */
  outputLog: { maxKb: number } | null;
}

/** The answer to spinning a shell under "Other terminals". */
export interface NewTerminal { session: string; terminalId: string; snapshot: Snapshot }

/** The answer to a search in a terminal's history. `count` is null when the history could not be counted, and after a step. */
export interface FindResult { found: boolean; count: number | null }

export interface OtherTerminal {
  socket: string;
  session: string;
  terminalId: string;
  runtime: Runtime;
  command: string;
}

export interface Snapshot {
  socket: string;
  workloads: WorkloadView[];
  others: OtherTerminal[];
}

export type ServerEvent =
  | { t: 'snapshot'; data: Snapshot }
  | { t: 'changed'; workload: string; what: string }
  | TeamProgress;

/** What the runner did with one role: `started`, `already up`, `restarted`, `stopped`, `refused`, `failed`… */
export interface TeamRoleResult { role: string; action: string; ok: boolean; detail?: string }
/**
 * Sent to every browser while a team-wide action runs: after each role, and once at the end
 * (`end`, without a `result`), whether the action went through or not.
 */
export interface TeamProgress { t: 'team'; workload: string; verb: LifecycleVerb; done: number; total: number; end: boolean; result: TeamRoleResult | null }
/** The answer to a team-wide action. `error`: what the runner said besides its results, when it failed as a whole. */
export interface TeamResult { workload: string; verb: LifecycleVerb; code: number; roles: TeamRoleResult[]; error: string | null }
/**
 * The answer to adding a front: the workload file is written when this arrives. `started`
 * false: the file holds the front, but its role did not start; `output` says why.
 */
export interface FrontAdded { role: string; terminalId: string; started: boolean; output: string; snapshot: Snapshot }
/** The answer to removing a front: its role was stopped and the workload file no longer holds it. */
export interface FrontRemoved { role: string; snapshot: Snapshot }

/** Client to server on /ws/term. Server to client: binary frames are terminal output. */
export type TermClientMsg = { t: 'i'; d: string } | { t: 'r'; c: number; r: number };
export type TermServerMsg = { t: 'exit' } | { t: 'error'; message: string };

export interface Envelope<T> { ok: boolean; data: T | null; error: string | null }

export interface BoardView {
  rel: string;
  columns: string[];
  fields: string[];
  /** The board's `status_enum`, in its order: the order a sort by status follows. */
  statusEnum: string[];
  /** The board's `front_field`: the field the front filter looks at. */
  frontField: string;
  rows: Record<string, unknown>[];
  malformed: number;
  /** Rows in the ledger file, good and malformed. A blank line is not a row. */
  lines: number;
  /** The line of each malformed row, counted from 1 as an editor does. At most the first 50. */
  skipped: number[];
  /** When the ledger file last changed, in ms since 1970; null if it does not exist. */
  mtime: number | null;
  /** The workloads that use this board file: this one first, then those of its workspace group. One entry when it is not shared. */
  group: string[];
  /** True for a fenced ledger (it has its `init` row): tasks change only through checked operations. */
  fenced: boolean;
  /** Rows of a fenced ledger that were not legal and changed nothing: line, task, operation, reason. At most the last 50. */
  ignored: { line: number; id: string; op: string; reason: string }[];
  ignoredCount: number;
  /** Control events of this board nobody has acknowledged yet (`wrk events`). */
  unreadEvents: number;
}
export interface FileEntry {
  path: string;
  size: number;
  mtime: number;
  /** In a findings folder: the role that wrote the file (the owner of its board task); null if not known. */
  author: string | null;
  /** In a findings folder of a workload with a scribe: whether the scribe has filed it. Null where nothing is filed. */
  filed: boolean | null;
}
export interface FileContent { path: string; text: string; truncated: boolean }
/** Why a search over the state folders does not show everything it could have found. */
export type StateSearchLimit = 'matches' | 'perFile' | 'files' | 'bytes' | 'listing';
/** One matching line: its number from 1, the line or a window of it, and where the hits are in `text`. */
export interface StateSearchHit { line: number; text: string; hits: [number, number][]; cutStart: boolean; cutEnd: boolean }
/** A file with matching lines. `more`: the file has matching lines that are not in `matches`. */
export interface StateSearchFile { root: string; path: string; matches: StateSearchHit[]; more: boolean }
export interface StateSearchResult {
  query: string;
  /** The state keys whose folders were searched; a declared folder that does not exist yet is left out. */
  roots: string[];
  files: StateSearchFile[];
  /** Matching lines in `files`. */
  total: number;
  /** Files whose text was read. */
  scanned: number;
  /** Files that were not read: over the size limit, not text, or gone or unreadable when their turn came. */
  skipped: { large: number; binary: number; unreadable: number };
  /** The limits that cut the result short; empty when the result is whole. */
  truncated: StateSearchLimit[];
}
/** The newest part of a role's output log: raw terminal output, escape sequences and all. */
export interface OutputLogView {
  role: string;
  /** False: the role has no log on disk. */
  exists: boolean;
  /** Bytes on disk. */
  size: number;
  /** Bytes in `data`, the newest ones. */
  shown: number;
  /** True when `data` is not the whole log: older output is on disk but was not sent. */
  truncated: boolean;
  /** When the log was last written, in ms since 1970; null without a log. */
  mtime: number | null;
  /** The bytes, as base64. */
  data: string;
}
/** One page of the in-app manual: its path under help/ and its first heading. */
export interface HelpEntry { path: string; title: string }
export interface HelpDoc { path: string; title: string; text: string }

/** The three places configuration lives: the solWrk folder, this host, and each workload file. */
export type ConfigLayer = 'general' | 'local' | 'workload';
/** Which form fits a file: the app settings, a workload file, the keyboard shortcuts, or none (raw YAML only). */
export type ConfigForm = 'settings' | 'workload' | 'shortcuts' | 'colors' | null;
export interface ConfigEntry {
  layer: ConfigLayer;
  /** general: `solwrk.yaml`; local: the file name; workload: the workload file's full path. */
  id: string;
  label: string;
  /** The file's location, for display. */
  path: string;
  exists: boolean;
  form: ConfigForm;
  /** Why a workload file does not load, if it does not. */
  error: string | null;
}
export interface ConfigDoc extends ConfigEntry {
  text: string;
  /** A fingerprint of the file as read. A save sends it back, so a change made elsewhere is not overwritten. */
  sha: string | null;
  /** For a settings file: the values in force below this layer (defaults, and the general layer under local). */
  inherited: Record<string, number | string | string[]> | null;
}
/** What the "New workload" dialog offers: the default folder and the starting points. */
export interface NewWorkloadInfo { dir: string; templates: { id: string; label: string; desc: string }[] }
/** One folder of the host, as the file picker of the New workload dialog shows it: subfolders and YAML files, hidden ones left out. */
export interface BrowseView { dir: string; parent: string | null; entries: { name: string; path: string; folder: boolean }[]; more: boolean }
/** The settings the browser itself needs. */
/** The keyboard shortcuts in force: every command id with its combos, and what was wrong in `shortcuts.yaml` (those entries are not used). */
export interface ShortcutsView { bindings: Record<string, string[]>; errors: string[] }
export interface UiSettings {
  terminal_font_size: number;
  terminal_scrollback: number;
  colors?: Record<string, string>;
}
/** A skill: a folder under skills/ whose SKILL.md declares these parameters in its front matter. */
export type SkillParamType = 'text' | 'number' | 'bool' | 'choice' | 'path';
export type SkillValue = string | number | boolean;
export type SkillValues = Record<string, SkillValue>;
export interface SkillParam {
  key: string;
  label: string;
  type: SkillParamType;
  default: SkillValue;
  desc: string;
  min?: number;
  max?: number;
  /** For `choice`: the allowed values. */
  options?: string[];
}
export interface SkillView {
  id: string;
  name: string;
  description: string;
  /** The SKILL.md, for display. */
  path: string;
  /** Why the skill does not load, if it does not. It cannot be spun then. */
  error: string | null;
  params: SkillParam[];
  /** The values a spin starts from: the defaults with what is saved on this host on top. */
  values: SkillValues;
  tools: string[];
  permissionMode: string;
  model: string | null;
  /** Where the session starts, for display. */
  dir: string;
  runtime: Runtime;
  session: string;
  terminalId: string;
}
/** One skill with the text of its SKILL.md below the front matter. */
export interface SkillDoc extends SkillView { text: string }
/** The answer to a spin or a stop: what the runner said, and the terminal to open. */
export interface SkillRun { code: number; output: string; terminalId: string; session: string }
export type LifecycleVerb = 'up' | 'down' | 'restart';
export interface LifecycleResult { code: number; output: string }

/** The flow view: who talks to whom in a workload, and which files they share. */
export type FlowNodeKind = 'human' | 'agent' | 'shell' | 'board' | 'folder';
export interface FlowNode {
  id: string;
  kind: FlowNodeKind;
  label: string;
  /** A second line: the front of a worker, the path of a store. */
  sub: string;
  /** Layout column: 0 you and shells, 1 the roles you talk to and the board, 2 the other agents, 3 folders. */
  col: number;
  /** For a role: its id. For a folder: its state key. */
  ref: string | null;
  /** For a role: board tasks it owns now. For the board: tasks per status. For a folder: file count. */
  tasks: { id: string; status: string }[];
  counts: Record<string, number>;
  files: number;
  /** For a folder or the board: when it last changed, in ms since 1970; null if never. */
  changed: number | null;
}
/**
 * `message`: SendMessage between agents. `mention`: one is only told the other's name.
 * `ledger`: the board. `files`: a state folder. `types`: you, in the pane.
 */
export type FlowEdgeKind = 'message' | 'mention' | 'ledger' | 'files' | 'types';
export interface FlowEdge {
  from: string;
  to: string;
  kind: FlowEdgeKind;
  /** True if it also runs from `to` to `from`. */
  both: boolean;
  /** Why this link is drawn, for the tooltip. */
  why: string;
}
export interface FlowView { workload: string; nodes: FlowNode[]; edges: FlowEdge[] }

/** The roles view: every role of a workload as it is defined, with its prompt and boot turn filled in. */
export type RoleRefSource = 'builtin' | 'file' | 'inline';
export interface RoleDef {
  id: string;
  /** The id written in the workload file (`wrk` for `wrk-ingest`). */
  base: string;
  front: string | null;
  kind: 'claude' | 'shell';
  /** The agent's `--name`. For a shell role: its id. */
  name: string;
  pin: boolean;
  defaultUp: boolean;
  /** Claude roles only; a shell role has no tools, mode or model. */
  permissionMode: string | null;
  tools: string[];
  /** Tools the role cannot use at all. Empty for a shell role, or when none is taken away. */
  disallowedTools: string[];
  /** The model the role would start with now. Null: none named, so Claude's own default. */
  model: string | null;
  /** Where that model is found: Claude Code's own, or the local model server. Null for a shell role. */
  modelSource: 'claude' | 'local' | null;
  /** The prompt as the file names it (`builtin:worker`, `prompts/mgr.md`), where that is, and its text with the variables filled in. */
  promptRef: string | null;
  promptSource: RoleRefSource | null;
  prompt: string | null;
  /** The boot turn the same way; `inline` when the file holds the text itself. Null: the role starts without a first turn. */
  bootRef: string | null;
  bootSource: RoleRefSource | null;
  boot: string | null;
  /** A shell role's `command`; null for the plain login shell. */
  command: string | null;
  /** The command line the role is started with; the long texts are named, not shown. */
  launch: string;
  /** Why the prompt or boot turn could not be read, if so. */
  error: string | null;
}
export interface RolesView {
  workload: string;
  /** The workload file, for the way to the Config view. */
  file: string;
  namePrefix: string;
  activityHooks: boolean;
  roles: RoleDef[];
}

/** The models the Config view offers, per source, and the app settings that pick between them. */
export interface LocalModel {
  name: string;
  /** Size on disk and parameter count as the server reports them (`6.6 GB`, `9.7B`), when it does. */
  size: string | null;
  params: string | null;
}
export interface ModelsView {
  /** The app settings in force: the source of a workload that names none, and the default local model ('' when none). */
  source: 'claude' | 'local';
  localModel: string;
  /**
   * The names offered for Claude Code: the built-in ones, and with `listed` also what
   * Anthropic's API lists for the backend's API key. `error`: why that list could not be read.
   */
  claude: { models: string[]; listed: boolean; error: string | null };
  /** What the local server lists. `error`: why it could not be asked; the list is then empty. */
  local: { url: string; models: LocalModel[]; error: string | null };
}
