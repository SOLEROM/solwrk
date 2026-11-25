// The PTY broker: one tmux client per open terminal panel. Closing the socket kills the
// client, which is a detach. The tmux session and the program in it are never touched.
import { homedir } from 'node:os';
import type { IncomingMessage } from 'node:http';
import pty from 'node-pty';
import type { WebSocket } from 'ws';
import type { TermClientMsg, TermServerMsg } from '../../shared/src/protocol.js';
import type { Registry } from './registry.js';

const HIGH_WATER = 1 << 20; // pause the pty when this many bytes wait in the socket
const LOW_WATER = 1 << 18;
const MAX_TERMINALS = 64;
const clamp = (n: unknown, lo: number, hi: number, fallback: number): number =>
  typeof n === 'number' && Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.floor(n))) : fallback;

export class Broker {
  private readonly open = new Set<() => void>();
  /** Largest socket backlog seen, for the flood test and /api/health. */
  maxBuffered = 0;

  constructor(private readonly registry: Registry) {}

  get count(): number {
    return this.open.size;
  }

  closeAll(): void {
    for (const close of [...this.open]) close();
  }

  async attach(ws: WebSocket, req: IncomingMessage): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://local');
    const id = url.searchParams.get('id') ?? '';
    const send = (msg: TermServerMsg): void => {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
    };
    let gone = false;
    ws.on('close', () => (gone = true));
    let target = this.registry.target(id);
    if (!target) {
      await this.registry.refresh();
      target = this.registry.target(id);
    }
    if (gone || ws.readyState !== ws.OPEN) return; // the client left while we looked
    if (!target) {
      send({ t: 'error', message: 'not running' });
      ws.close(4404, 'not running');
      return;
    }
    if (this.open.size >= MAX_TERMINALS) {
      send({ t: 'error', message: 'too many open terminals' });
      ws.close(4429, 'too many terminals');
      return;
    }
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined && k !== 'TMUX' && k !== 'TMUX_PANE') env[k] = v;
    env.TERM = 'xterm-256color';
    const term = pty.spawn('tmux', ['-L', target.socket, 'attach-session', '-t', `=${target.session}`], {
      name: 'xterm-256color',
      cols: clamp(Number(url.searchParams.get('cols')), 2, 500, 120),
      rows: clamp(Number(url.searchParams.get('rows')), 2, 300, 32),
      cwd: homedir(),
      env,
      encoding: null,
    });

    let paused = false;
    let closed = false;
    const drain = setInterval(() => {
      if (paused && ws.bufferedAmount < LOW_WATER) {
        paused = false;
        term.resume();
      }
    }, 25);
    const close = (): void => {
      if (closed) return;
      closed = true;
      clearInterval(drain);
      this.open.delete(close);
      try { term.kill(); } catch { /* already gone */ }
      if (ws.readyState === ws.OPEN) ws.close(1000);
    };
    this.open.add(close);

    term.onData((chunk: string | Buffer) => {
      if (ws.readyState !== ws.OPEN) return;
      ws.send(chunk, { binary: true });
      if (ws.bufferedAmount > this.maxBuffered) this.maxBuffered = ws.bufferedAmount;
      if (!paused && ws.bufferedAmount > HIGH_WATER) {
        paused = true;
        term.pause();
      }
    });
    term.onExit(() => {
      if (ws.readyState === ws.OPEN) send({ t: 'exit' });
      close();
    });
    ws.on('message', (data, isBinary) => {
      if (isBinary || closed) return;
      let msg: TermClientMsg;
      try {
        msg = JSON.parse(String(data)) as TermClientMsg;
      } catch {
        return;
      }
      if (typeof msg !== 'object' || msg === null) return;
      if (msg.t === 'i' && typeof msg.d === 'string') term.write(msg.d);
      else if (msg.t === 'r') term.resize(clamp(msg.c, 2, 500, 120), clamp(msg.r, 2, 300, 32));
    });
    ws.on('close', close);
    ws.on('error', close);
  }
}
