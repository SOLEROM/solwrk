// Wire types shared by the backend and the frontend. Types only: the frontend imports this
// file without pulling any Node code into the browser bundle.
export type Runtime = 'up' | 'exited' | 'missing';
/** Output-based: `active` means the pane printed something in the last few seconds. */
export type Activity = 'active' | 'quiet' | 'unknown';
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
  /** tmux clients attached to the role's session, from any terminal or cockpit. */
  clients: number;
  activity: Activity;
  /** Set while a Claude role waits for you (a permission, an approval, a choice): the question on its screen. */
  attention: string | null;
  terminalId: string;
}

export interface WorkloadView {
  id: string;
  file: string;
  root: string;
  error: string | null;
  roles: RoleView[];
  presets: { name: string; layout: PresetLayout }[];
  board: { rel: string } | null;
  state: { key: string; rel: string }[];
}

/** The answer to spinning a shell under "Other terminals". */
export interface NewTerminal { session: string; terminalId: string; snapshot: Snapshot }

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
  | { t: 'changed'; workload: string; what: string };

/** Client to server on /ws/term. Server to client: binary frames are terminal output. */
export type TermClientMsg = { t: 'i'; d: string } | { t: 'r'; c: number; r: number };
export type TermServerMsg = { t: 'exit' } | { t: 'error'; message: string };

export interface Envelope<T> { ok: boolean; data: T | null; error: string | null }

export interface BoardView {
  rel: string;
  columns: string[];
  fields: string[];
  rows: Record<string, unknown>[];
  malformed: number;
}
export interface FileEntry { path: string; size: number; mtime: number }
export interface FileContent { path: string; text: string; truncated: boolean }
/** One page of the in-app manual: its path under help/ and its first heading. */
export interface HelpEntry { path: string; title: string }
export interface HelpDoc { path: string; title: string; text: string }

/** The three places configuration lives: the solWrk folder, this host, and each workload file. */
export type ConfigLayer = 'general' | 'local' | 'workload';
/** Which form fits a file: the app settings, a workload file, or none (raw YAML only). */
export type ConfigForm = 'settings' | 'workload' | null;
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
/** The settings the browser itself needs. */
export interface UiSettings { terminal_font_size: number; terminal_scrollback: number }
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
