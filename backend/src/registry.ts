// The session registry: what the workload files expect, reconciled with what tmux really
// has. It only observes. Nothing here starts, stops or changes a session.
import { EventEmitter } from 'node:events';
import { statSync } from 'node:fs';
import { activityFile, FAILURE_TIMEOUT_S, readActivity } from '../../shared/src/activity.js';
import { failureReason, MANAGER_TOLD, NOBODY_TOLD } from '../../shared/src/failure.js';
import { terminalIdForOther, terminalIdForRole } from '../../shared/src/ids.js';
import { attentionOf } from '../../shared/src/attention.js';
import { hiddenWorkloadFiles, knownWorkloadFiles } from '../../shared/src/known.js';
import { outputLogSize } from '../../shared/src/outputlog.js';
import { tmuxSocket } from '../../shared/src/paths.js';
import type { Activity, OtherTerminal, RoleView, Snapshot, WorkloadView } from '../../shared/src/protocol.js';
import { loadWorkload, type Workload } from '../../shared/src/spec.js';
import { captureScreen, isLogging, listPanes, paneFor, paneTimes, runtimeOf, snapshotPanes, type PaneInfo } from '../../shared/src/tmux.js';

interface Loaded { mtime: number; workload: Workload | null; error: string | null }
export interface TerminalTarget { socket: string; session: string }

/** What the registry takes from the app settings. All of it can change while it runs. */
export interface RegistrySettings { files: string[]; extraSockets: string[]; pollMs: number; activeWithin: number }

export class Registry extends EventEmitter {
  private readonly cache = new Map<string, Loaded>();
  private readonly targets = new Map<string, TerminalTarget>();
  private byId = new Map<string, Workload>();
  private last: Snapshot = { socket: tmuxSocket(), workloads: [], others: [] };
  private lastJson = '';
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<Snapshot> | null = null;
  private files: string[] = [];
  private activeWithin = 4;

  constructor(private configured: string[], private extraSockets: string[], private pollMs = 2000) {
    super();
  }

  start(): void {
    void this.refresh();
    this.timer = setInterval(() => void this.refresh(), this.pollMs);
  }

  /** Take new settings. The next refresh uses them; a running poll timer is restarted. */
  configure(next: RegistrySettings): void {
    this.configured = next.files;
    this.extraSockets = next.extraSockets;
    this.activeWithin = next.activeWithin;
    if (next.pollMs === this.pollMs) return;
    this.pollMs = next.pollMs;
    if (!this.timer) return;
    clearInterval(this.timer);
    this.timer = setInterval(() => void this.refresh(), this.pollMs);
  }

  /** The workload files the last refresh looked at, valid or not. */
  workloadFiles = (): string[] => this.files;
  /** Read this workload file again on the next refresh, whatever its timestamp. */
  forget(file: string): void {
    this.cache.delete(file);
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

  /** A refresh that starts now: one already under way may predate a change just made. */
  async refreshNow(): Promise<Snapshot> {
    await this.running;
    return this.refresh();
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
    // A tmux that did not answer says nothing about what runs: the last picture stays, and
    // no role is shown as missing because of it.
    const snap = await snapshotPanes(socket);
    if (snap.status === 'failed' && this.last) return this.last;
    const panes = snap.panes;
    // A file taken off the menu stays off, unless its roles run: those are always shown.
    const hidden = new Set(hiddenWorkloadFiles());
    const listed = [...this.configured, ...knownWorkloadFiles()].filter((f) => !hidden.has(f));
    const files = [...new Set([...listed, ...panes.map((p) => p.file).filter(Boolean)])];
    const byId = new Map<string, Workload>();
    const targets = new Map<string, TerminalTarget>();
    const claimed = new Set<string>();
    const views: WorkloadView[] = [];
    let invalid = 0;

    for (const file of files) {
      const { workload, error } = this.load(file);
      if (!workload || byId.has(workload.name)) {
        views.push({
          id: `invalid-${++invalid}`, base: '', siblings: [], file, root: '', roles: [], presets: [], board: null, state: [], outputLog: null,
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
          runtime, exitStatus: pane?.dead ? pane.exitStatus : null, ...paneTimes(pane), clients: pane?.clients ?? 0,
          activity: activityOf(pane, this.activeWithin), attention: null, failure: null,
          logging: isLogging(pane), hasLog: outputLogSize(workload.name, role.id) !== null, terminalId,
          titleSide: role.titleSide, titleColor: role.titleColor, borderColor: role.borderColor, borderWidth: role.borderWidth, bgcolor: role.bgcolor,
        };
      });
      // A Claude role that shows a question is waiting for the human: read its screen. With
      // activity hooks, Claude also says so itself, and says whether it works or sits idle.
      await Promise.all(roles.map(async (view) => {
        const pane = view.kind === 'claude' && view.runtime === 'up' ? paneFor(panes, workload.name, view.id) : undefined;
        if (!pane) return;
        view.attention = attentionOf(await captureScreen(pane.session, socket));
        const hook = workload.activityHooks ? hookActivityOf(workload.name, view.id, pane) : null;
        if (!hook) return;
        view.activity = hook.activity;
        if (hook.asking) view.attention ??= ASKING;
        // A failed role shows no dialog, so it never "needs you": it is marked, with who was told.
        view.failure = hook.failed ? [hook.failed.reason, hook.failed.told === undefined ? null : hook.failed.told ? MANAGER_TOLD : NOBODY_TOLD].filter(Boolean).join('. ') : null;
      }));
      views.push({
        id: workload.name, base: workload.base, siblings: [], file, root: workload.root, error: null, roles,
        presets: workload.presets,
        board: workload.board ? { rel: workload.board.rel } : null,
        state: Object.entries(workload.state).map(([key, v]) => ({ key, rel: v.rel })),
        outputLog: workload.outputLog,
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

    // Workspace groups: the workloads with the same `base` are each other's siblings.
    const groups = new Map<string, string[]>();
    for (const w of byId.values()) groups.set(w.base, [...(groups.get(w.base) ?? []), w.name]);
    for (const view of views) {
      if (view.error) continue;
      view.siblings = (groups.get(view.base) ?? []).filter((id) => id !== view.id);
    }

    views.sort((a, b) => a.id.localeCompare(b.id));
    const next: Snapshot = { socket, workloads: views, others };
    this.byId = byId;
    this.files = files;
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

/** Shown for a role that waits for you when its screen does not give the question. */
const ASKING = 'is waiting for your answer';
// Esc in the middle of a turn fires no hook, so "working" would stay forever. A working
// Claude redraws its screen every second; one that is silent this long was interrupted.
const WORKING_STALE_S = 15;

/** What the role's hooks last said, or null to fall back on terminal output. */
function hookActivityOf(workload: string, role: string, pane: PaneInfo): { activity: Activity; asking: boolean; failed: { reason: string; told: boolean | undefined } | null } | null {
  const hook = readActivity(activityFile(workload, role));
  if (!hook || hook.state === 'ended') return null;
  if (hook.state === 'attention') return { activity: 'idle', asking: true, failed: null };
  const silent = pane.quietFor !== null && pane.quietFor > WORKING_STALE_S;
  // An API error ended the role's last turn and it has not started another: it waits for a decision.
  // `wrk role-failed` says whether the manager was told within its hook timeout. A failure
  // that stays without the answer longer (the command was killed) counts as told to nobody.
  const overdue = hook.failure !== undefined && Date.now() / 1000 - hook.failure.ts > FAILURE_TIMEOUT_S + 5;
  const failed = hook.failure ? { reason: failureReason(hook.failure.error, hook.failure.detail), told: hook.failure.told ?? (overdue ? false : undefined) } : null;
  return { activity: hook.state === 'working' && !silent ? 'working' : 'idle', asking: false, failed };
}

function activityOf(pane: PaneInfo | undefined, activeWithin: number): Activity {
  if (!pane || pane.dead || pane.quietFor === null) return 'unknown';
  return pane.quietFor <= activeWithin ? 'active' : 'quiet';
}
