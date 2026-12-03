#!/usr/bin/env node
// The cockpit backend: auth gate, session registry, PTY broker, lifecycle gateway and
// read-only file views, on one loopback listener.
import { existsSync, readFileSync, promises as fs } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance, type FastifyReply } from 'fastify';
import { WebSocketServer, type WebSocket } from 'ws';
import { parse } from 'yaml';
import { isId } from '../../shared/src/ids.js';
import { hideWorkloadFile, readMenu, setOpenWorkload } from '../../shared/src/known.js';
import { checkColors } from '../../shared/src/colors.js';
import { ensureDir, generalColorsFile, repoRoot, stateDir } from '../../shared/src/paths.js';
import type { Envelope, ServerEvent, UiSettings } from '../../shared/src/protocol.js';
import { Auth, lanAddresses, loadOrCreateToken, WS_PROTOCOL } from './auth.js';
import { Broker } from './broker.js';
import { defaultPort, loadSettings } from './config.js';
import { configCheck, configDoc, configSave, configTree } from './configdocs.js';
import { modelsView } from './models.js';
import { shortcutsInForce } from './shortcuts.js';
import { helpDoc, helpPages } from './help.js';
import { addWorkload, browseHost, createWorkload, newWorkloadInfo } from './newworkload.js';
import { buildRoles } from '../../shared/src/roledefs.js';
import type { Workload } from '../../shared/src/spec.js';
import { boardView, FileError, FileObserver, filesView, flowView, readFile } from './files.js';
import { LifecycleError, runLifecycle, validateLifecycle } from './lifecycle.js';
import { findInTerminal } from './find.js';
import { NamedLayoutError, NamedLayouts } from './namedlayouts.js';
import { logView, removeLog } from './outputlog.js';
import { removeOther, spinShell } from './otherterminals.js';
import { Registry } from './registry.js';
import { saveSkill, skillDoc, skillViews, spinSkill, stopSkill } from './skills.js';
import { searchState } from './statesearch.js';
import { Busy, frontAdd, frontRemove, runTeam, teamLabel, teamVerb } from './team.js';

export interface ServerOptions {
  port: number;
  token: string;
  /** Workload files to show besides those named in the settings files. */
  workloads?: string[];
  extraSockets?: string[];
  /** Overrides `poll_ms` from the settings files (tests use a short interval). */
  pollMs?: number;
  staticDir?: string;
  extraOrigins?: string[];
  /** Origins allowed to embed the cockpit in a frame (for example a local dock shell). */
  frameAncestors?: string[];
  /** The folder of manual pages shown by the Help view (default: help/ in this repository). */
  helpDir?: string;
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
const LAYOUT_ID = /^(user|auto|ws)\.[A-Za-z0-9_-]{1,40}$/; // ws.<workload>: the workspace of one workload
const LAYOUT_WORKLOAD = /^[A-Za-z0-9_-]{1,40}$/; // as in LAYOUT_ID: it becomes part of a file name
const LOOPBACK = '127.0.0.1'; // the default bind; --public binds every IPv4 interface

export async function createCockpit(options: ServerOptions): Promise<Cockpit> {
  const auth = new Auth(options.token, options.extraOrigins, options.public ? [] : null);
  const registry = new Registry([], [], options.pollMs);
  const broker = new Broker(registry);
  const staticDir = options.staticDir ?? join(repoRoot(), 'frontend', 'dist');
  const helpDir = options.helpDir ?? join(repoRoot(), 'help');
  const layoutsDir = join(stateDir(), 'layouts');
  const named = new NamedLayouts(layoutsDir);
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

  // The settings files are read at start and again after each save in the Config view, so
  // a change takes effect without a restart. What the options name is always added.
  let frameAncestors = "'self'";
  let ui: UiSettings = { terminal_font_size: 13, terminal_scrollback: 2000 };
  const applySettings = (): void => {
    const s = loadSettings();
    const all = (a: string[], b: string[] = []): string[] => [...new Set([...a, ...b])];
    registry.configure({
      files: all(s.workloads, options.workloads), extraSockets: all(s.extra_sockets, options.extraSockets),
      pollMs: options.pollMs ?? s.poll_ms, activeWithin: s.active_within_s,
    });
    auth.setAllowedHosts(all(s.allowed_hosts, options.allowedHosts));
    frameAncestors = ["'self'", ...all(s.frame_ancestors, options.frameAncestors)].join(' ');
    let colors: Record<string, string> | undefined;
    try {
      const text = readFileSync(generalColorsFile(), 'utf8');
      const { values } = checkColors(parse(text));
      if (Object.keys(values).length > 0) colors = values;
    } catch { /* file missing or unreadable: use defaults */ }
    ui = { terminal_font_size: s.terminal_font_size, terminal_scrollback: s.terminal_scrollback, ...(colors ? { colors } : {}) };
  };
  applySettings();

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
  app.get('/api/workloads', async () => ok(await registry.refreshNow()));

  const workloadOr404 = (id: string): NonNullable<ReturnType<Registry['workload']>> => {
    const workload = registry.workload(id);
    if (!workload) throw new FileError('unknown workload', 404);
    return workload;
  };
  /** The other workloads of the same workspace group (same `base`). */
  const siblingsOf = (workload: Workload): Workload[] =>
    registry.workloads().filter((w) => w.base === workload.base && w.name !== workload.name);
  app.get<{ Params: { id: string } }>('/api/workloads/:id/board', async (req) => {
    const workload = workloadOr404(req.params.id);
    return ok(boardView(workload, siblingsOf(workload)));
  });
  app.get<{ Params: { id: string } }>('/api/workloads/:id/roles', async (req) => ok(buildRoles(workloadOr404(req.params.id), loadSettings())));
  app.get<{ Params: { id: string } }>('/api/workloads/:id/flow', async (req) => {
    const workload = workloadOr404(req.params.id);
    return ok(await flowView(workload, siblingsOf(workload)));
  });
  app.get<{ Params: { id: string; root: string } }>('/api/workloads/:id/files/:root', async (req) =>
    ok(await filesView(workloadOr404(req.params.id), req.params.root)));
  app.get<{ Params: { id: string; root: string }; Querystring: { path?: string } }>('/api/workloads/:id/file/:root', async (req) =>
    ok(await readFile(workloadOr404(req.params.id), req.params.root, req.query.path)));
  // A word or a phrase in every state folder of the workload; not the find in a terminal below.
  app.get<{ Params: { id: string }; Querystring: { q?: unknown } }>('/api/workloads/:id/search', async (req) =>
    ok(await searchState(workloadOr404(req.params.id), req.query.q)));

  // The output log of a role (`output_log: true`): its newest bytes, and deleting it. Read from
  // the state folder, so it answers also when the role is down.
  app.get<{ Params: { id: string; role: string }; Querystring: { bytes?: unknown } }>('/api/workloads/:id/log/:role', async (req) =>
    ok(logView(workloadOr404(req.params.id), req.params.role, req.query.bytes)));
  app.post<{ Params: { id: string; role: string } }>('/api/workloads/:id/log/:role/remove', async (req) => {
    const done = await removeLog(workloadOr404(req.params.id), req.params.role);
    await registry.refreshNow();
    return ok(done);
  });

  // The menu of workloads: which one the cockpit showed last, and taking one off the list.
  // Both are kept in the state folder, so they outlive a restart of the service.
  app.get('/api/menu', async () => ok({ open: readMenu().open }));
  app.put<{ Body: { open?: unknown } | null }>('/api/menu', async (req) => {
    const open = req.body?.open ?? null;
    if (open !== null && !isId(open)) throw new FileError('open must be a workload name');
    setOpenWorkload(open);
    return ok({ open });
  });
  app.post<{ Body: { file?: unknown } | null }>('/api/workloads/remove', async (req) => {
    const view = (await registry.refreshNow()).workloads.find((w) => w.file === req.body?.file);
    if (!view) throw new FileError('unknown workload file', 404);
    if (view.roles.some((r) => r.runtime !== 'missing')) throw new FileError(`${view.id} still has terminals in tmux; stop the whole workload first`, 409);
    hideWorkloadFile(view.file);
    registry.forget(view.file);
    return ok(await registry.refreshNow());
  });

  // "Other terminals": a new shell, and ending a session that is not a role.
  app.post('/api/terminals/new', async () => ok(await spinShell(registry)));
  app.post<{ Body: { terminalId?: unknown } | null }>('/api/terminals/remove', async (req) => ok(await removeOther(registry, req.body?.terminalId)));
  // Find in a terminal's history: tmux searches, in the copy mode of the pane. No terminal text is returned.
  app.post<{ Body: { terminalId?: unknown; query?: unknown; step?: unknown } | null }>('/api/terminals/find', async (req) =>
    ok(await findInTerminal(registry, req.body?.terminalId, req.body?.step, req.body?.query)));

  app.get('/api/help/tree', async () => ok(await helpPages(helpDir)));
  app.get<{ Querystring: { path?: string } }>('/api/help/doc', async (req) => ok(await helpDoc(helpDir, req.query.path)));

  // The Config view: the settings files and the workload files, read and saved as text.
  type ConfigQuery = { layer?: string; id?: string };
  type ConfigBody = { layer?: unknown; id?: unknown; text?: unknown; sha?: unknown } | null;
  app.get('/api/settings', async () => ok(ui));
  // The keyboard shortcuts in force. Read from the file each time: it is small, and a save or an edit by hand counts at once.
  app.get('/api/shortcuts', async () => ok(await shortcutsInForce()));
  // The models the forms offer: Claude Code's, and what the local model server lists right now.
  app.get('/api/models', async () => ok(await modelsView()));
  app.get('/api/config/tree', async () => ok(await configTree(registry)));
  app.get<{ Querystring: ConfigQuery }>('/api/config/doc', async (req) => ok(await configDoc(registry, req.query.layer, req.query.id)));
  app.post<{ Body: ConfigBody }>('/api/config/check', async (req) =>
    ok({ problem: configCheck(registry, req.body?.layer, req.body?.id, req.body?.text) }));
  app.put<{ Body: ConfigBody }>('/api/config/doc', async (req) => {
    const doc = await configSave(registry, req.body?.layer, req.body?.id, req.body?.text, req.body?.sha);
    if (doc.layer !== 'workload') applySettings();
    await registry.refreshNow();
    return ok(await configDoc(registry, doc.layer, doc.id));
  });

  // New workloads: create one from a starting point, or list a file that exists already.
  app.get('/api/config/new', async () => ok(newWorkloadInfo()));
  app.get<{ Querystring: { dir?: unknown } }>('/api/config/browse', async (req) => ok(await browseHost(req.query.dir)));
  app.post<{ Body: { mode?: unknown; name?: unknown; dir?: unknown; template?: unknown; file?: unknown } | null }>('/api/config/workload', async (req) => {
    const file = req.body?.mode === 'add' ? await addWorkload(registry, req.body) : await createWorkload(registry, req.body);
    return ok(await configDoc(registry, 'workload', file));
  });

  // The Skills view: the skills in skills/, their parameters, and one tmux session per skill.
  type SkillRoute = { Params: { id: string }; Body: { values?: unknown } | null };
  app.get('/api/skills', async () => ok(await skillViews()));
  app.get<SkillRoute>('/api/skills/:id', async (req) => ok(await skillDoc(req.params.id)));
  app.put<SkillRoute>('/api/skills/:id/values', async (req) => ok(await saveSkill(req.params.id, req.body?.values)));
  app.post<SkillRoute>('/api/skills/:id/spin', async (req) => {
    const run = await spinSkill(req.params.id, req.body?.values);
    await registry.refreshNow();
    return ok(run);
  });
  app.post<SkillRoute>('/api/skills/:id/stop', async (req) => {
    const run = await stopSkill(req.params.id);
    await registry.refreshNow();
    return ok(run);
  });

  // One workload-level action per workload at a time: a second one is refused with 409.
  const busy = new Busy();
  app.post('/api/lifecycle', async (req) => {
    const { verb, file, roles } = validateLifecycle(registry, req.body);
    // Without roles the call means the default set or the whole workload: a team-wide action too.
    const result = await (roles.length === 0 ? busy.run(file, `wrk ${verb}`, () => runLifecycle(verb, file, roles)) : runLifecycle(verb, file, roles));
    await registry.refresh();
    return ok(result);
  });

  // The whole team at once: start what is not running, or restart or stop what has a session.
  // The runner does it role by role; each result is also sent on /ws/events as it arrives.
  type WorkloadBody = { Params: { id: string }; Body: Record<string, unknown> | null };
  app.post<WorkloadBody>('/api/workloads/:id/team', async (req) => {
    const workload = workloadOr404(req.params.id);
    const verb = teamVerb(req.body?.verb);
    const result = await busy.run(workload.file, teamLabel(verb, workload.name), () => runTeam(verb, workload, broadcast));
    await registry.refreshNow();
    return ok(result);
  });
  // Read the project again: the workload file whatever its timestamp, the tmux sessions, and
  // the watches on the board and the state folders. Every open panel of the workload is told
  // to load its content anew. Nothing is started, stopped or written.
  app.post<{ Params: { id: string } }>('/api/workloads/:id/refresh', async (req) => {
    const before = workloadOr404(req.params.id);
    registry.forget(before.file);
    const snapshot = await registry.refreshNow();
    observer.sync(registry.workloads(), true);
    const now = registry.workload(req.params.id) ?? before; // a file that no longer loads: its panels show that
    const parts = [...new Set(['config', 'board', ...Object.keys(before.state), ...Object.keys(now.state)])];
    // The siblings of a workspace group show the same board and folders: their panels reload too.
    const targets = [req.params.id, ...(snapshot.workloads.find((w) => w.id === req.params.id)?.siblings ?? [])];
    for (const target of targets) for (const what of parts) broadcast({ t: 'changed', workload: target, what });
    return ok(snapshot);
  });
  // A front more or less on a worker role: the workload file is changed as by a save in the
  // Config view, and the front's role is started after the write, or stopped before it.
  app.post<WorkloadBody>('/api/workloads/:id/fronts', async (req) => {
    const workload = workloadOr404(req.params.id);
    return ok(await busy.run(workload.file, 'Add front', () => frontAdd(registry, workload, req.body ?? {})));
  });
  app.post<WorkloadBody>('/api/workloads/:id/fronts/remove', async (req) => {
    const workload = workloadOr404(req.params.id);
    return ok(await busy.run(workload.file, 'Remove front', () => frontRemove(registry, workload, req.body ?? {})));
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
    const target = join(layoutsDir, `${req.params.id}.json`);
    const tmp = `${target}.${process.pid}.${Date.now()}.tmp`; // replaced in one step: a reader never sees half a layout
    await fs.writeFile(tmp, JSON.stringify(req.body), { mode: 0o600 });
    await fs.rename(tmp, target);
    return ok(true);
  });

  // The layouts saved under a name, several per workload. Names travel in the query or the
  // body, never in the path: they are free text.
  type NamedBody = { name?: unknown; layout?: unknown; overwrite?: unknown; from?: unknown; to?: unknown; direction?: unknown } | null;
  const workloadOf = (id: string): string => {
    if (!LAYOUT_WORKLOAD.test(id)) throw new NamedLayoutError('bad workload name', 400);
    return id;
  };
  app.get<{ Params: { workload: string } }>('/api/named-layouts/:workload', async (req) => ok(await named.list(workloadOf(req.params.workload))));
  app.get<{ Params: { workload: string }; Querystring: { name?: string } }>('/api/named-layouts/:workload/layout', async (req) =>
    ok(await named.get(workloadOf(req.params.workload), req.query.name)));
  app.put<{ Params: { workload: string }; Body: NamedBody }>('/api/named-layouts/:workload', async (req) =>
    ok(await named.save(workloadOf(req.params.workload), req.body?.name, req.body?.layout, req.body?.overwrite === true)));
  app.post<{ Params: { workload: string }; Body: NamedBody }>('/api/named-layouts/:workload/rename', async (req) =>
    ok(await named.rename(workloadOf(req.params.workload), req.body?.from, req.body?.to)));
  app.post<{ Params: { workload: string }; Body: NamedBody }>('/api/named-layouts/:workload/remove', async (req) =>
    ok(await named.remove(workloadOf(req.params.workload), req.body?.name)));
  app.post<{ Params: { workload: string }; Body: NamedBody }>('/api/named-layouts/:workload/reorder', async (req) => {
    const direction = req.body?.direction;
    if (direction !== -1 && direction !== 1) throw new NamedLayoutError('direction must be -1 or 1', 400);
    return ok(await named.reorder(workloadOf(req.params.workload), req.body?.name, direction));
  });

  app.setErrorHandler((err: Error & { statusCode?: number }, _req, reply) => {
    if (err instanceof NamedLayoutError) return reply.send(fail(reply, err.status, err.message));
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
      // The picture of this moment, not the one of the last poll: a page opened right after a
      // `wrk up` would else lay out, and offer layouts for, a team that is only half there.
      void registry.refreshNow().then((data) => {
        if (ws.readyState === ws.OPEN) ws.send(JSON.stringify({ t: 'snapshot', data } satisfies ServerEvent));
      });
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
  const token = loadOrCreateToken();
  const extraOrigins = (process.env.SOLWRK_DEV_ORIGIN ?? '').split(',').filter(Boolean);
  const cockpit = await createCockpit({
    port, token, extraOrigins,
    workloads: workloads.filter((w) => typeof w === 'string').map((w) => resolve(w)),
    public: open,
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
