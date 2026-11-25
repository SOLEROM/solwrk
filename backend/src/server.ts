#!/usr/bin/env node
// The cockpit backend: auth gate, session registry, PTY broker, lifecycle gateway and
// read-only file views, on one loopback listener.
import { existsSync, promises as fs } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance, type FastifyReply } from 'fastify';
import { WebSocketServer, type WebSocket } from 'ws';
import { ensureDir, repoRoot, stateDir } from '../../shared/src/paths.js';
import type { Envelope, ServerEvent } from '../../shared/src/protocol.js';
import { Auth, lanAddresses, loadOrCreateToken, WS_PROTOCOL } from './auth.js';
import { Broker } from './broker.js';
import { defaultPort, loadConfig } from './config.js';
import { boardView, FileError, FileObserver, listFiles, readFile } from './files.js';
import { LifecycleError, runLifecycle, validateLifecycle } from './lifecycle.js';
import { Registry } from './registry.js';

export interface ServerOptions {
  port: number;
  token: string;
  workloads?: string[];
  extraSockets?: string[];
  pollMs?: number;
  staticDir?: string;
  extraOrigins?: string[];
  /** Origins allowed to embed the cockpit in a frame (for example a local dock shell). */
  frameAncestors?: string[];
  /** Bind every interface instead of loopback. The token, Host and Origin checks stay. */
  public?: boolean;
  /** With `public`: extra host names this machine is reached by. */
  allowedHosts?: string[];
}

export interface Cockpit {
  app: FastifyInstance;
  registry: Registry;
  broker: Broker;
  port: number;
  close(): Promise<void>;
}

const ok = <T>(data: T): Envelope<T> => ({ ok: true, data, error: null });
const fail = (reply: FastifyReply, status: number, error: string): Envelope<null> => {
  void reply.code(status);
  return { ok: false, data: null, error };
};
const LAYOUT_ID = /^(user|auto)\.[A-Za-z0-9_-]{1,40}$/;
const LOOPBACK = '127.0.0.1'; // the default bind; --public binds every IPv4 interface

export async function createCockpit(options: ServerOptions): Promise<Cockpit> {
  const auth = new Auth(options.token, options.extraOrigins, options.public ? options.allowedHosts ?? [] : null);
  const registry = new Registry(options.workloads ?? [], options.extraSockets ?? [], options.pollMs);
  const broker = new Broker(registry);
  const staticDir = options.staticDir ?? join(repoRoot(), 'frontend', 'dist');
  const layoutsDir = join(stateDir(), 'layouts');
  const app = Fastify({ logger: false, bodyLimit: 512 * 1024 });
  const eventClients = new Set<WebSocket>();
  const broadcast = (event: ServerEvent): void => {
    const text = JSON.stringify(event);
    for (const ws of eventClients) {
      if (ws.readyState !== ws.OPEN) continue;
      if (ws.bufferedAmount > 4 << 20) ws.terminate(); // a client that never reads must not grow memory
      else ws.send(text);
    }
  };
  const observer = new FileObserver((workload, what) => broadcast({ t: 'changed', workload, what }));
  registry.on('snapshot', (data) => {
    observer.sync(registry.workloads());
    broadcast({ t: 'snapshot', data });
  });

  const frameAncestors = ["'self'", ...(options.frameAncestors ?? [])].join(' ');

  // ---- the gate: every request passes here before any route runs ----------------------
  // Static files (the frontend bundle) hold no secrets and are served to any loopback
  // client. Everything under /api/ needs the token.
  app.addHook('onRequest', async (req, reply) => {
    void reply.header('X-Content-Type-Options', 'nosniff');
    void reply.header('Referrer-Policy', 'no-referrer');
    void reply.header(
      'Content-Security-Policy',
      "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'; " +
        `object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors ${frameAncestors}`,
    );
    if (!auth.hostOk(req.raw)) return reply.code(403).send(fail(reply, 403, 'forbidden host'));
    const mutating = req.method !== 'GET' && req.method !== 'HEAD';
    if (!auth.originOk(req.raw, mutating)) return reply.code(403).send(fail(reply, 403, 'forbidden origin'));
    if (!req.url.split('?')[0].startsWith('/api/')) {
      if (mutating) return reply.code(405).send(fail(reply, 405, 'method not allowed'));
      return;
    }
    const result = auth.check(req.raw);
    if (result === 'rate-limited') return reply.code(429).send(fail(reply, 429, 'too many wrong tokens; wait a minute'));
    if (result !== 'ok') return reply.code(401).send(fail(reply, 401, 'not signed in'));
  });

  // ---- API ----------------------------------------------------------------------------
  app.get('/api/session', async () => ok(true));
  app.get('/api/health', async () => ok({ terminals: broker.count, maxBuffered: broker.maxBuffered, rss: process.memoryUsage().rss }));
  app.get('/api/workloads', async () => ok(await registry.refresh()));

  const workloadOr404 = (id: string): NonNullable<ReturnType<Registry['workload']>> => {
    const workload = registry.workload(id);
    if (!workload) throw new FileError('unknown workload', 404);
    return workload;
  };
  app.get<{ Params: { id: string } }>('/api/workloads/:id/board', async (req) => ok(boardView(workloadOr404(req.params.id))));
  app.get<{ Params: { id: string; root: string } }>('/api/workloads/:id/files/:root', async (req) =>
    ok(await listFiles(workloadOr404(req.params.id), req.params.root)));
  app.get<{ Params: { id: string; root: string }; Querystring: { path?: string } }>('/api/workloads/:id/file/:root', async (req) =>
    ok(await readFile(workloadOr404(req.params.id), req.params.root, req.query.path)));

  app.post('/api/lifecycle', async (req) => {
    const { verb, file, roles } = validateLifecycle(registry, req.body);
    const result = await runLifecycle(verb, file, roles);
    await registry.refresh();
    return ok(result);
  });

  app.get<{ Params: { id: string } }>('/api/layouts/:id', async (req, reply) => {
    if (!LAYOUT_ID.test(req.params.id)) return fail(reply, 400, 'bad layout id');
    try {
      return ok(JSON.parse(await fs.readFile(join(layoutsDir, `${req.params.id}.json`), 'utf8')) as unknown);
    } catch {
      return ok(null);
    }
  });
  app.put<{ Params: { id: string } }>('/api/layouts/:id', async (req, reply) => {
    if (!LAYOUT_ID.test(req.params.id)) return fail(reply, 400, 'bad layout id');
    if (typeof req.body !== 'object' || req.body === null) return fail(reply, 400, 'a layout must be a JSON object');
    ensureDir(layoutsDir);
    await fs.writeFile(join(layoutsDir, `${req.params.id}.json`), JSON.stringify(req.body), { mode: 0o600 });
    return ok(true);
  });

  app.setErrorHandler((err: Error & { statusCode?: number }, _req, reply) => {
    if (err instanceof FileError) return reply.send(fail(reply, err.status, err.message));
    if (err instanceof LifecycleError) return reply.send(fail(reply, 400, err.message));
    const status = err.statusCode && err.statusCode >= 400 && err.statusCode < 500 ? err.statusCode : 500;
    if (status === 500) console.error('solwrk:', err); // details stay on the server
    return reply.send(fail(reply, status, status === 500 ? 'internal error' : err.message));
  });

  app.setNotFoundHandler((_req, reply) => reply.send(fail(reply, 404, 'not found')));

  if (existsSync(join(staticDir, 'index.html'))) {
    await app.register(fastifyStatic, { root: staticDir, prefix: '/' });
  } else {
    app.get('/', async (_req, reply) =>
      reply.type('text/html; charset=utf-8').send('<p>solWrk backend is running, but the frontend is not built. Run <code>./install.sh</code>.</p>'));
  }

  // ---- WebSockets: the same gate, applied to the upgrade request ------------------------
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1 << 20, handleProtocols: () => WS_PROTOCOL });
  app.server.on('upgrade', (req: IncomingMessage, socket, head) => {
    socket.on('error', () => socket.destroy()); // a reset during the handshake must not take the process down
    const path = (req.url ?? '').split('?')[0];
    const allowed = auth.hostOk(req) && auth.originOk(req, true) && auth.check(req) === 'ok';
    if (!allowed || (path !== '/ws/term' && path !== '/ws/events')) {
      socket.end(`HTTP/1.1 ${allowed ? '404 Not Found' : '403 Forbidden'}\r\nConnection: close\r\n\r\n`);
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      ws.on('error', () => ws.terminate());
      if (path === '/ws/term') {
        void broker.attach(ws, req).catch(() => ws.close(1011));
        return;
      }
      eventClients.add(ws);
      ws.on('close', () => eventClients.delete(ws));
      ws.send(JSON.stringify({ t: 'snapshot', data: registry.snapshot() } satisfies ServerEvent));
    });
  });

  await registry.refresh();
  observer.sync(registry.workloads());
  registry.start();
  await app.listen({ port: options.port, host: options.public ? '0.0.0.0' : LOOPBACK });
  const address = app.server.address();
  const port = typeof address === 'object' && address ? address.port : options.port;

  return {
    app, registry, broker, port,
    async close() {
      registry.stop();
      broker.closeAll(); // detaches every panel; the tmux sessions stay
      for (const ws of eventClients) ws.terminate();
      wss.close();
      await observer.close();
      await app.close();
    },
  };
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  let port = defaultPort();
  let open = false;
  const workloads: string[] = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--port') port = Number(args[++i]);
    else if (args[i] === '--workload') workloads.push(args[++i]);
    else if (args[i] === '--public') open = true;
    else if (args[i] === '--help' || args[i] === '-h') {
      console.log('usage: server [--port N] [--public] [--workload FILE]…   (see run.sh)');
      return;
    } else throw new Error(`unknown argument: ${args[i]}`);
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('--port needs a port number');
  const config = loadConfig();
  const token = loadOrCreateToken();
  const extraOrigins = (process.env.SOLWRK_DEV_ORIGIN ?? '').split(',').filter(Boolean);
  const cockpit = await createCockpit({
    port, token, extraOrigins,
    workloads: [...config.workloads, ...workloads.filter((w) => typeof w === 'string')],
    extraSockets: config.extraSockets,
    frameAncestors: config.frameAncestors,
    public: open,
    allowedHosts: config.allowedHosts,
  });
  if (open) {
    console.log(`solWrk cockpit listening on 0.0.0.0:${cockpit.port} (every network interface)`);
    console.log(`open:  http://${LOOPBACK}:${cockpit.port}/?token=${token}`);
    for (const ip of lanAddresses()) console.log(`       http://${ip}:${cockpit.port}/?token=${token}`);
    console.log('WARNING: this is plain HTTP. Anyone who can read traffic on this network sees the token and');
    console.log('every keystroke, and anyone with a link has a shell as this user. Use only on a network you trust.');
  } else {
    console.log(`solWrk cockpit listening on http://${LOOPBACK}:${cockpit.port} (loopback only)`);
    console.log(`open:  http://${LOOPBACK}:${cockpit.port}/?token=${token}`);
    console.log('The link signs this browser in. Treat it like a password: it gives access to live terminals.');
  }
  process.on('uncaughtException', (err) => console.error('solwrk: uncaught error (continuing):', err));
  process.on('unhandledRejection', (err) => console.error('solwrk: unhandled rejection (continuing):', err));
  const stop = (): void => {
    void cockpit.close().finally(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err: unknown) => {
    const e = err as NodeJS.ErrnoException;
    console.error(e.code === 'EADDRINUSE' ? 'solwrk: that port is already in use (is the cockpit already running?)' : `solwrk: ${e.message}`);
    process.exit(1);
  });
}
