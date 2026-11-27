// The one place that talks to tmux. Always an argument array, never a shell string.
import { execFile } from 'node:child_process';
import { sessionName } from './ids.js';
import { tmuxConfFile, tmuxSocket } from './paths.js';

export type Runtime = 'up' | 'exited' | 'missing';

export interface PaneInfo {
  session: string;
  dead: boolean;
  exitStatus: number | null;
  clients: number;
  /** Seconds since the pane last produced output. */
  quietFor: number | null;
  command: string;
  workload: string;
  role: string;
  /** The agent's `--name`, for a Claude role started by a wrk that tags it; otherwise empty. */
  name: string;
  /** When the pane's current process was started, in ms since 1970; null for a role started by a wrk that did not record it. */
  startedAt: number | null;
  /** When the process of a dead pane ended, in ms since 1970, as tmux reports it; otherwise null. */
  diedAt: number | null;
  /** True while tmux copies the pane's output to a command (`pipe-pane`): the role's output log is being written. */
  piped: boolean;
  file: string;
}

export interface TmuxResult { code: number; stdout: string; stderr: string }

export function tmux(args: string[], socket = tmuxSocket(), maxBuffer = 4 << 20): Promise<TmuxResult> {
  return new Promise((resolvePromise) => {
    execFile('tmux', ['-L', socket, '-f', tmuxConfFile(), ...args], { maxBuffer }, (err, stdout, stderr) => {
      const code = err ? (typeof (err as { code?: unknown }).code === 'number' ? ((err as { code: number }).code) : 1) : 0;
      resolvePromise({ code, stdout, stderr });
    });
  });
}

const SEP = '|||';
const FIELDS = [
  '#{session_name}', '#{pane_dead}', '#{pane_dead_status}', '#{session_attached}', '#{window_activity}',
  '#{pane_current_command}', '#{@solwrk_workload}', '#{@solwrk_role}', '#{@solwrk_name}', '#{@solwrk_started}', '#{pane_dead_time}', '#{pane_pipe}',
  '#{@solwrk_file}', // last: a path may contain the separator
];

/** A time tmux printed, as a whole number above zero; anything else is null. */
const timeOf = (text: string, factor: number): number | null => (/^[1-9]\d*$/.test(text) ? Number(text) * factor : null);

/**
 * True for a pane whose terminal is closed while tmux has not collected its process: dead,
 * with neither an exit status nor a time of death.
 *
 * A tmux built with libutempter (Debian, Ubuntu) can stay there for good. When a pane's
 * terminal closes, tmux runs the utempter helper, and the library sets SIGCHLD to its default
 * for that moment; if the pane's own process ends just then, its SIGCHLD is thrown away and
 * the process stays a zombie until some other child of the server ends. Measured on tmux 3.4:
 * about every second role that exits by itself at once.
 */
export const uncollected = (pane: PaneInfo): boolean => pane.dead && pane.exitStatus === null && pane.diedAt === null;

/** The panes tmux was already asked to collect: once per start of a pane, since an older tmux has no time of death to show. */
const nudged = new Set<string>();

/**
 * Every pane on the socket. An absent server is an empty list, not an error.
 *
 * A pane that is `uncollected` makes tmux run one empty job first: the end of that job is a
 * SIGCHLD, and on it tmux collects every child that has ended, the pane's process among
 * them. The list is then read again, for at most a moment, and has the exit status and the
 * time of death.
 */
export async function listPanes(socket = tmuxSocket()): Promise<PaneInfo[]> {
  const read = async (): Promise<PaneInfo[]> => {
    const res = await tmux(['list-panes', '-a', '-F', FIELDS.join(SEP)], socket);
    return res.code === 0 ? parsePanes(res.stdout, Date.now() / 1000) : [];
  };
  const panes = await read();
  const key = (pane: PaneInfo): string => `${socket}\n${pane.session}\n${pane.startedAt ?? ''}`;
  const stuck = panes.filter((pane) => uncollected(pane) && !nudged.has(key(pane)));
  if (stuck.length === 0) return panes;
  if (nudged.size > 2000) nudged.clear();
  for (const pane of stuck) nudged.add(key(pane));
  // In the background: a job tmux waits for would hang this call if its own SIGCHLD were lost the same way.
  await tmux(['run-shell', '-b', 'true'], socket);
  let now = panes;
  for (let i = 0; i < 10; i++) {
    await new Promise((r) => setTimeout(r, 15));
    now = await read();
    if (!now.some((pane) => uncollected(pane) && stuck.some((was) => was.session === pane.session))) break;
  }
  return now;
}

/** The lines of `list-panes` in the format above. `now` is in seconds since 1970. */
export function parsePanes(stdout: string, now: number): PaneInfo[] {
  const seen = new Set<string>();
  const out: PaneInfo[] = [];
  for (const line of stdout.split('\n')) {
    const f = line.split(SEP);
    if (f.length < FIELDS.length || seen.has(f[0])) continue; // one row per session: its first pane
    seen.add(f[0]);
    const activity = Number(f[4]);
    out.push({
      session: f[0],
      dead: f[1] === '1',
      exitStatus: f[2] === '' ? null : Number(f[2]),
      clients: Number(f[3]) || 0,
      quietFor: activity > 0 ? Math.max(0, Math.round(now - activity)) : null,
      command: f[5],
      workload: f[6],
      role: f[7],
      name: f[8],
      startedAt: timeOf(f[9], 1),
      diedAt: f[1] === '1' ? timeOf(f[10], 1000) : null,
      piped: f[11] === '1',
      file: f.slice(12).join(SEP),
    });
  }
  return out;
}

/** What a session's pane shows now, as plain text. Empty if it cannot be read. */
export async function captureScreen(session: string, socket = tmuxSocket()): Promise<string> {
  const res = await tmux(['capture-pane', '-p', '-J', '-t', `=${session}:`], socket);
  return res.code === 0 ? res.stdout : '';
}

/**
 * A pane's whole history and its screen as plain text, one line per terminal row (wrapped
 * lines are not joined). Null if it cannot be read. 50 000 rows can be tens of megabytes.
 */
export async function captureHistory(session: string, socket = tmuxSocket()): Promise<string | null> {
  const res = await tmux(['capture-pane', '-p', '-S', '-', '-t', `=${session}:`], socket, 64 << 20);
  return res.code === 0 ? res.stdout : null;
}

export const runtimeOf = (pane: PaneInfo | undefined): Runtime => (!pane ? 'missing' : pane.dead ? 'exited' : 'up');

/** True while a role's output is being written to its log: the pane lives and tmux pipes it. */
export const isLogging = (pane: PaneInfo | undefined): boolean => pane !== undefined && !pane.dead && pane.piped;

/** A role's start and exit time as the wire carries them: the start only while it is up, the exit only once it exited. */
export const paneTimes = (pane: PaneInfo | undefined): { startedAt: number | null; exitedAt: number | null } => ({
  startedAt: pane && !pane.dead ? pane.startedAt : null,
  exitedAt: pane?.dead ? pane.diedAt : null,
});

/** Find a role's pane by its tags, falling back to the session name. */
export function paneFor(panes: PaneInfo[], workload: string, role: string): PaneInfo | undefined {
  return (
    panes.find((p) => p.workload === workload && p.role === role) ??
    panes.find((p) => p.workload === '' && p.session === sessionName(workload, role))
  );
}

/** Options a running server needs. A fresh server gets the same from runner/tmux.conf. */
export async function applyServerOptions(socket = tmuxSocket()): Promise<void> {
  await tmux(['source-file', tmuxConfFile()], socket);
}
