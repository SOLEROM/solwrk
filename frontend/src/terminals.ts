// Terminal sessions live outside React: one xterm.js instance and one WebSocket per open
// panel, kept in a map so that moving a panel around the dock never recreates them.
import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import type { Runtime, TermServerMsg } from '../../shared/src/protocol.js';
import { openSocket } from './api.js';
import { askLifecycle, roleByTerminal, store } from './store.js';

const THEME = {
  background: '#0b0e13', foreground: '#c9d1d9', cursor: '#79c0ff', selectionBackground: '#264f78',
  black: '#484f58', red: '#ff7b72', green: '#3fb950', yellow: '#d29922', blue: '#58a6ff',
  magenta: '#bc8cff', cyan: '#39c5cf', white: '#b1bac4', brightBlack: '#6e7681', brightRed: '#ffa198',
  brightGreen: '#56d364', brightYellow: '#e3b341', brightBlue: '#79c0ff', brightMagenta: '#d2a8ff',
  brightCyan: '#56d4dd', brightWhite: '#f0f6fc',
};

type Link = 'idle' | 'connecting' | 'attached' | 'detached';

export class TermSession {
  readonly element = document.createElement('div');
  private readonly host = document.createElement('div');
  private readonly overlay = document.createElement('div');
  private readonly term = new Terminal({
    fontFamily: '"JetBrains Mono", "DejaVu Sans Mono", Menlo, Consolas, monospace',
    fontSize: store.getState().ui.terminal_font_size, scrollback: store.getState().ui.terminal_scrollback,
    theme: THEME, cursorBlink: true, allowProposedApi: true,
  });
  private readonly fit = new FitAddon();
  private ws: WebSocket | null = null;
  private link: Link = 'idle';
  private retry = 0;
  private retryTimer = 0;
  private fitTimer = 0;
  private disposed = false;
  private readonly unsubscribe: () => void;
  private readonly observer: ResizeObserver;

  constructor(readonly id: string) {
    this.element.className = 'term-panel';
    this.host.className = 'term-host';
    this.overlay.className = 'term-overlay';
    this.element.append(this.host, this.overlay);
    this.term.loadAddon(this.fit);
    this.term.open(this.host);
    this.term.onData((d) => this.send({ t: 'i', d }));
    this.term.onResize(({ cols, rows }) => this.send({ t: 'r', c: cols, r: rows }));
    this.observer = new ResizeObserver(() => {
      window.clearTimeout(this.fitTimer);
      this.fitTimer = window.setTimeout(() => this.refit(), 80); // debounce: tmux resizes for every client
    });
    this.observer.observe(this.host);
    this.unsubscribe = store.subscribe(() => this.sync());
    this.sync();
  }

  focus(): void {
    this.term.focus();
  }

  dispose(): void {
    this.disposed = true;
    window.clearTimeout(this.retryTimer);
    window.clearTimeout(this.fitTimer);
    this.unsubscribe();
    this.observer.disconnect();
    this.ws?.close(); // a detach: the tmux session keeps running
    this.term.dispose();
    this.element.remove();
  }

  private runtime(): Runtime {
    const role = roleByTerminal(this.id);
    if (role) return role.role.runtime;
    const other = store.getState().snapshot?.others.find((o) => o.terminalId === this.id);
    return other ? other.runtime : 'missing';
  }

  private refit(): void {
    if (this.disposed || this.host.clientWidth < 20 || this.host.clientHeight < 20) return;
    try {
      this.fit.fit();
    } catch {
      /* not laid out yet */
    }
  }

  private send(msg: object): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  /** Bring the connection and the overlay in line with what the registry reports. */
  private sync(): void {
    if (this.disposed) return;
    const runtime = this.runtime();
    if (runtime !== 'missing' && this.link === 'idle') this.connect();
    this.paint(runtime);
  }

  private connect(): void {
    if (this.disposed) return;
    this.refit();
    this.link = 'connecting';
    const ws = openSocket(`/ws/term?id=${encodeURIComponent(this.id)}&cols=${this.term.cols}&rows=${this.term.rows}`);
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    let ended = false;
    ws.onopen = () => {
      this.link = 'attached';
      this.retry = 0;
      this.term.reset(); // tmux redraws the live screen on attach, so nothing is replayed
      this.send({ t: 'r', c: this.term.cols, r: this.term.rows });
      this.paint(this.runtime());
    };
    ws.onmessage = (event) => {
      if (event.data instanceof ArrayBuffer) this.term.write(new Uint8Array(event.data));
      else if ((JSON.parse(String(event.data)) as TermServerMsg).t !== undefined) ended = true;
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      if (this.disposed) return;
      if (ended) {
        this.link = 'idle'; // the session ended or is not running; wait for the registry
      } else {
        this.link = 'detached';
        const wait = [1000, 2000, 5000][Math.min(this.retry++, 2)];
        this.retryTimer = window.setTimeout(() => {
          this.link = 'idle';
          this.sync();
        }, wait);
      }
      this.paint(this.runtime());
    };
  }

  private paint(runtime: Runtime): void {
    const info = roleByTerminal(this.id);
    const key = `${runtime}|${this.link}|${info?.role.exitStatus ?? ''}`;
    if (this.overlay.dataset.key === key) return;
    this.overlay.dataset.key = key;
    this.overlay.replaceChildren();
    this.overlay.className = 'term-overlay';
    const button = (label: string, run: () => void): HTMLButtonElement => {
      const b = document.createElement('button');
      b.textContent = label;
      b.onclick = run;
      return b;
    };
    const text = (cls: string, value: string): HTMLDivElement => {
      const d = document.createElement('div');
      d.className = cls;
      d.textContent = value;
      return d;
    };
    if (runtime === 'missing') {
      this.overlay.classList.add('full');
      this.overlay.append(text('big', 'not running'));
      this.overlay.append(text('dim', info
        ? 'Opening this panel started nothing. The role runs only when you start it.'
        : 'This terminal is gone. Closing the panel is safe.'));
      if (info) this.overlay.append(button('Start role…', () => askLifecycle('up', info.workload.id, [info.role.id], info.role.id)));
    } else if (runtime === 'exited') {
      this.overlay.classList.add('bar', 'warn');
      const code = info?.role.exitStatus;
      this.overlay.append(text('', `exited${code === null || code === undefined ? '' : ` (status ${code})`} — last screen kept`));
      if (info) this.overlay.append(button('Restart role…', () => askLifecycle('restart', info.workload.id, [info.role.id], info.role.id)));
    } else if (this.link === 'detached' || this.link === 'connecting') {
      this.overlay.classList.add('bar');
      this.overlay.append(text('', this.link === 'connecting' ? 'attaching…' : 'connection lost — the terminal keeps running in tmux; reattaching…'));
    }
  }
}

const sessions = new Map<string, TermSession>();
const pendingDispose = new Map<string, number>();

/** The session for a terminal id, created on first use. */
export function acquire(id: string): TermSession {
  window.clearTimeout(pendingDispose.get(id));
  pendingDispose.delete(id);
  let session = sessions.get(id);
  if (!session) {
    session = new TermSession(id);
    sessions.set(id, session);
  }
  return session;
}

/** Called when a panel goes away. Delayed, so a layout switch that re-adds it keeps the session. */
export function release(id: string): void {
  window.clearTimeout(pendingDispose.get(id));
  pendingDispose.set(id, window.setTimeout(() => {
    pendingDispose.delete(id);
    sessions.get(id)?.dispose();
    sessions.delete(id);
  }, 400));
}
