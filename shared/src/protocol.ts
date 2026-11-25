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
export type LifecycleVerb = 'up' | 'down' | 'restart';
export interface LifecycleResult { code: number; output: string }
