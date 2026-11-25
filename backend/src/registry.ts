// The session registry: what the workload files expect, reconciled with what tmux really
// has. It only observes. Nothing here starts, stops or changes a session.
import { EventEmitter } from 'node:events';
import { statSync } from 'node:fs';
import { terminalIdForOther, terminalIdForRole } from '../../shared/src/ids.js';
import { knownWorkloadFiles } from '../../shared/src/known.js';
import { tmuxSocket } from '../../shared/src/paths.js';
import type { Activity, OtherTerminal, RoleView, Snapshot, WorkloadView } from '../../shared/src/protocol.js';
import { loadWorkload, type Workload } from '../../shared/src/spec.js';
import { listPanes, paneFor, runtimeOf, type PaneInfo } from '../../shared/src/tmux.js';

interface Loaded { mtime: number; workload: Workload | null; error: string | null }
export interface TerminalTarget { socket: string; session: string }

const ACTIVE_WITHIN_SECONDS = 4;

export class Registry extends EventEmitter {
  private readonly cache = new Map<string, Loaded>();
  private readonly targets = new Map<string, TerminalTarget>();
  private byId = new Map<string, Workload>();
  private last: Snapshot = { socket: tmuxSocket(), workloads: [], others: [] };
  private lastJson = '';
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<Snapshot> | null = null;

  constructor(private readonly configured: string[], private readonly extraSockets: string[], private readonly pollMs = 2000) {
    super();
  }

  start(): void {
    void this.refresh();
    this.timer = setInterval(() => void this.refresh(), this.pollMs);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  snapshot = (): Snapshot => this.last;
  workload = (id: string): Workload | undefined => this.byId.get(id);
  workloads = (): Workload[] => [...this.byId.values()];
  /** The tmux session behind a terminal id, only if the registry has seen it running. */
  target = (terminalId: string): TerminalTarget | undefined => this.targets.get(terminalId);

  refresh(): Promise<Snapshot> {
    this.running ??= this.build()
      .catch((err: unknown) => {
        console.error('solwrk: registry refresh failed:', err);
        return this.last;
      })
      .finally(() => (this.running = null));
    return this.running;
  }

  private load(file: string): Loaded {
    let mtime = -1;
    try {
      mtime = statSync(file).mtimeMs;
    } catch {
      /* reported by loadWorkload below */
    }
    const hit = this.cache.get(file);
    if (hit && hit.mtime === mtime) return hit;
    let entry: Loaded;
    try {
      entry = { mtime, workload: loadWorkload(file), error: null };
    } catch (err) {
      entry = { mtime, workload: null, error: (err as Error).message };
    }
    this.cache.set(file, entry);
    return entry;
  }

  private async build(): Promise<Snapshot> {
    const socket = tmuxSocket();
    const panes = await listPanes(socket);
    const files = [...new Set([...this.configured, ...knownWorkloadFiles(), ...panes.map((p) => p.file).filter(Boolean)])];
    const byId = new Map<string, Workload>();
    const targets = new Map<string, TerminalTarget>();
    const claimed = new Set<string>();
    const views: WorkloadView[] = [];
    let invalid = 0;

    for (const file of files) {
      const { workload, error } = this.load(file);
      if (!workload || byId.has(workload.name)) {
        views.push({
          id: `invalid-${++invalid}`, file, root: '', roles: [], presets: [], board: null, state: [],
          error: error ?? `another loaded file already defines a workload named "${workload!.name}"`,
        });
        continue;
      }
      byId.set(workload.name, workload);
      const roles: RoleView[] = workload.roles.map((role) => {
        const pane = paneFor(panes, workload.name, role.id);
        const runtime = runtimeOf(pane);
        const terminalId = terminalIdForRole(workload.name, role.id);
        if (pane) {
          claimed.add(pane.session);
          targets.set(terminalId, { socket, session: pane.session });
        }
        return {
          id: role.id, name: role.name, kind: role.kind, front: role.front, pin: role.pin, defaultUp: role.defaultUp,
          runtime, exitStatus: pane?.dead ? pane.exitStatus : null, clients: pane?.clients ?? 0,
          activity: activityOf(pane), terminalId,
        };
      });
      views.push({
        id: workload.name, file, root: workload.root, error: null, roles,
        presets: workload.presets,
        board: workload.board ? { rel: workload.board.rel } : null,
        state: Object.entries(workload.state).map(([key, v]) => ({ key, rel: v.rel })),
      });
    }

    const others: OtherTerminal[] = [];
    const addOthers = (sock: string, list: PaneInfo[]): void => {
      for (const pane of list) {
        if (sock === socket && claimed.has(pane.session)) continue;
        const terminalId = terminalIdForOther(sock, pane.session);
        targets.set(terminalId, { socket: sock, session: pane.session });
        others.push({ socket: sock, session: pane.session, terminalId, runtime: runtimeOf(pane), command: pane.command });
      }
    };
    addOthers(socket, panes);
    for (const extra of this.extraSockets) if (extra !== socket) addOthers(extra, await listPanes(extra));

    views.sort((a, b) => a.id.localeCompare(b.id));
    const next: Snapshot = { socket, workloads: views, others };
    this.byId = byId;
    this.targets.clear();
    for (const [k, v] of targets) this.targets.set(k, v);
    const json = JSON.stringify(next);
    this.last = next;
    if (json !== this.lastJson) {
      this.lastJson = json;
      this.emit('snapshot', next);
    }
    return next;
  }
}

function activityOf(pane: PaneInfo | undefined): Activity {
  if (!pane || pane.dead || pane.quietFor === null) return 'unknown';
  return pane.quietFor <= ACTIVE_WITHIN_SECONDS ? 'active' : 'quiet';
}
