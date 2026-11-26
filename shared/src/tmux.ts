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
  file: string;
}

export interface TmuxResult { code: number; stdout: string; stderr: string }

export function tmux(args: string[], socket = tmuxSocket()): Promise<TmuxResult> {
  return new Promise((resolvePromise) => {
    execFile('tmux', ['-L', socket, '-f', tmuxConfFile(), ...args], { maxBuffer: 4 << 20 }, (err, stdout, stderr) => {
      const code = err ? (typeof (err as { code?: unknown }).code === 'number' ? ((err as { code: number }).code) : 1) : 0;
      resolvePromise({ code, stdout, stderr });
    });
  });
}

const SEP = '|||';
const FIELDS = [
  '#{session_name}', '#{pane_dead}', '#{pane_dead_status}', '#{session_attached}', '#{window_activity}',
  '#{pane_current_command}', '#{@solwrk_workload}', '#{@solwrk_role}', '#{@solwrk_file}',
];

/** Every pane on the socket. An absent server is an empty list, not an error. */
export async function listPanes(socket = tmuxSocket()): Promise<PaneInfo[]> {
  const res = await tmux(['list-panes', '-a', '-F', FIELDS.join(SEP)], socket);
  if (res.code !== 0) return [];
  const now = Date.now() / 1000;
  const seen = new Set<string>();
  const out: PaneInfo[] = [];
  for (const line of res.stdout.split('\n')) {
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
      file: f.slice(8).join(SEP),
    });
  }
  return out;
}

/** What a session's pane shows now, as plain text. Empty if it cannot be read. */
export async function captureScreen(session: string, socket = tmuxSocket()): Promise<string> {
  const res = await tmux(['capture-pane', '-p', '-J', '-t', `=${session}:`], socket);
  return res.code === 0 ? res.stdout : '';
}

export const runtimeOf = (pane: PaneInfo | undefined): Runtime => (!pane ? 'missing' : pane.dead ? 'exited' : 'up');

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
