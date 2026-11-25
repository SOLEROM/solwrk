import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { isolate, killServer, makeProject, sleep, tmuxRaw, until, wrk } from './helpers.js';

const { dir, socket } = isolate('backend');
const file = makeProject(dir);
const root = dirname(file);
const TOKEN = 'T'.repeat(43);

type Cockpit = Awaited<ReturnType<typeof import('../backend/src/server.js')['createCockpit']>>;
let cockpit: Cockpit;
let port = 0;
const BEARER = `Bearer ${TOKEN}`;

interface Res { status: number; headers: http.IncomingHttpHeaders; body: string; json: any }
function call(method: string, path: string, opts: { headers?: Record<string, string>; body?: unknown; auth?: boolean } = {}): Promise<Res> {
  return new Promise((resolvePromise, reject) => {
    const payload = opts.body === undefined ? undefined : JSON.stringify(opts.body);
    const headers: Record<string, string> = { Host: `127.0.0.1:${port}` };
    if (opts.auth !== false) headers.Authorization = BEARER;
    if (method !== 'GET') headers.Origin = `http://127.0.0.1:${port}`;
    if (payload) Object.assign(headers, { 'Content-Type': 'application/json', 'Content-Length': String(Buffer.byteLength(payload)) });
    Object.assign(headers, opts.headers);
    for (const key of Object.keys(headers)) if (headers[key] === '') delete headers[key];
    const req = http.request({ host: '127.0.0.1', port, method, path, headers }, (res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () => {
        let json: unknown = null;
        try { json = JSON.parse(body); } catch { /* not json */ }
        resolvePromise({ status: res.statusCode ?? 0, headers: res.headers, body, json });
      });
    });
    req.on('error', reject);
    req.end(payload);
  });
}

function socketTo(path: string, headers: Record<string, string> = {}): WebSocket {
  const { token = TOKEN, ...rest } = headers;
  return new WebSocket(`ws://127.0.0.1:${port}${path}`, ['solwrk', `solwrk.auth.${token}`], {
    headers: { Origin: `http://127.0.0.1:${port}`, ...rest },
  });
}
const refused = (ws: WebSocket): Promise<number> =>
  new Promise((r) => {
    ws.on('unexpected-response', (_req, res) => r(res.statusCode ?? 0));
    ws.on('open', () => r(101));
    ws.on('error', () => undefined);
  });

function openTerm(id: string): Promise<{ ws: WebSocket; text: () => string; closed: Promise<number> }> {
  return new Promise((resolvePromise) => {
    const ws = socketTo(`/ws/term?id=${encodeURIComponent(id)}&cols=100&rows=30`);
    let text = '';
    ws.on('message', (data, isBinary) => (text += isBinary ? (data as Buffer).toString('utf8') : `<<${String(data)}>>`));
    const closed = new Promise<number>((r) => ws.on('close', (code) => r(code)));
    ws.on('open', () => resolvePromise({ ws, text: () => text, closed }));
  });
}
const roleOf = async (id: string): Promise<any> =>
  (await call('GET', '/api/workloads')).json.data.workloads.find((w: any) => w.id === 'demo').roles.find((r: any) => r.id === id);

beforeAll(async () => {
  killServer(socket);
  const { createCockpit } = await import('../backend/src/server.js');
  cockpit = await createCockpit({ port: 0, token: TOKEN, workloads: [file], pollMs: 300, staticDir: join(dir, 'no-frontend') });
  port = cockpit.port;
});
afterAll(async () => {
  await cockpit?.close();
  killServer(socket);
});

describe('auth gate', () => {
  it('listens on loopback only', () => {
    expect((cockpit.app.server.address() as { address: string }).address).toBe('127.0.0.1');
  });

  it('refuses API requests without the token or with a wrong one', async () => {
    expect((await call('GET', '/api/workloads', { auth: false })).status).toBe(401);
    expect((await call('GET', '/api/workloads', { headers: { Authorization: 'Bearer guess' } })).status).toBe(401);
    expect((await call('GET', '/api/workloads', { auth: false, headers: { Cookie: `solwrk_session=${TOKEN}` } })).status).toBe(401);
    expect((await call('GET', `/api/workloads?token=${TOKEN}`, { auth: false })).status).toBe(401);
  });

  it('accepts the token as a header and never sets a cookie', async () => {
    const res = await call('GET', '/api/session');
    expect(res.status).toBe(200);
    expect(res.headers['set-cookie']).toBeUndefined();
    expect((await call('GET', `/?token=${TOKEN}`, { auth: false })).headers['set-cookie']).toBeUndefined();
    expect(String(res.headers['content-security-policy'])).toContain("frame-ancestors 'self'");
  });

  it('refuses a foreign Host and a foreign or missing Origin, even with the token', async () => {
    expect((await call('GET', '/api/workloads', { headers: { Host: 'evil.example:6009' } })).status).toBe(403);
    const body = { verb: 'up', workload: 'demo', roles: [] };
    expect((await call('POST', '/api/lifecycle', { body, headers: { Origin: 'http://evil.example' } })).status).toBe(403);
    expect((await call('POST', '/api/lifecycle', { body, headers: { Origin: `http://127.0.0.1:${port + 1}` } })).status).toBe(403);
    expect((await call('POST', '/api/lifecycle', { body, headers: { Origin: '' } })).status).toBe(403);
    expect(tmuxRaw(socket, ['list-sessions']).trim()).toBe('');
  });

  it('applies the same gate to WebSocket upgrades', async () => {
    expect(await refused(socketTo('/ws/events', { token: 'wrong' }))).toBe(403);
    expect(await refused(new WebSocket(`ws://127.0.0.1:${port}/ws/events`, { headers: { Origin: `http://127.0.0.1:${port}` } }))).toBe(403);
    expect(await refused(socketTo('/ws/events', { Origin: 'http://evil.example' }))).toBe(403);
    expect(await refused(socketTo('/ws/term?id=term:demo/sh', { Host: 'evil.example' }))).toBe(403);
    expect(await refused(socketTo('/ws/other'))).toBe(404);
  });

  it('survives a handshake that is reset, and junk frames on a terminal socket', async () => {
    const net = await import('node:net');
    await new Promise<void>((done) => {
      const sock = net.connect(port, '127.0.0.1', () => {
        sock.write('GET /ws/term HTTP/1.1\r\nHost: evil\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n');
        sock.resetAndDestroy();
        done();
      });
    });
    await sleep(100);
    expect((await call('GET', '/api/session')).status).toBe(200);
  });
});

describe('registry and lifecycle gateway', () => {
  it('shows missing roles as placeholders and spawns nothing by looking', async () => {
    const res = await call('GET', '/api/workloads');
    const demo = res.json.data.workloads.find((w: any) => w.id === 'demo');
    expect(demo.roles.map((r: any) => r.runtime)).toEqual(['missing', 'missing', 'missing', 'missing', 'missing', 'missing']);
    expect(demo.roles[0]).toMatchObject({ id: 'mgr', pin: true, terminalId: 'term:demo/mgr', activity: 'unknown' });
    const term = await openTerm('term:demo/sh');
    expect(await term.closed).toBe(4404);
    expect(tmuxRaw(socket, ['list-sessions']).trim()).toBe('');
  });

  it('refuses unknown verbs, workloads and roles', async () => {
    for (const body of [
      { verb: 'kill', workload: 'demo' }, { verb: 'up', workload: 'nope' }, { verb: 'up', workload: 'demo', roles: ['x; rm -rf /'] },
      { verb: 'restart', workload: 'demo', roles: [] }, { verb: 'up', workload: 'demo', roles: 'sh' }, {},
    ]) {
      const res = await call('POST', '/api/lifecycle', { body });
      expect(res.status).toBe(400);
      expect(res.json.ok).toBe(false);
    }
    expect(tmuxRaw(socket, ['list-sessions']).trim()).toBe('');
  });

  it('starts roles through the runner and reports them', async () => {
    const res = await call('POST', '/api/lifecycle', { body: { verb: 'up', workload: 'demo', roles: ['sh', 'mgr', 'quick'] } });
    expect(res.json.data.code).toBe(0);
    expect((await roleOf('sh')).runtime).toBe('up');
    await until(async () => (await roleOf('quick')).runtime === 'exited');
    // The exit code is best effort: tmux 3.4 can fail to collect it when a pane exits while
    // other clients are connecting (reproducible with plain tmux), so only its type is checked.
    expect([3, null]).toContain((await roleOf('quick')).exitStatus);
    expect((await roleOf('ask')).runtime).toBe('missing');
  });

  it('discovers sessions it did not start, as roles or as other terminals', async () => {
    wrk(['up', file, 'ask']);
    tmuxRaw(socket, ['new-session', '-d', '-s', 'scratch', 'sleep', '600']);
    await until(async () => (await roleOf('ask')).runtime === 'up');
    const snap = (await call('GET', '/api/workloads')).json.data;
    expect(snap.others).toMatchObject([{ session: 'scratch', terminalId: `other:${socket}/scratch`, runtime: 'up' }]);
  });

  it('pushes registry changes on the event stream', async () => {
    const ws = socketTo('/ws/events');
    const seen: any[] = [];
    ws.on('message', (d) => seen.push(JSON.parse(String(d))));
    await until(() => seen.length > 0);
    expect(seen[0].t).toBe('snapshot');
    wrk(['down', file, 'ask']);
    await until(() => seen.some((e, i) => i > 0 && e.t === 'snapshot' && e.data.workloads[0].roles.find((r: any) => r.id === 'ask').runtime === 'missing'));
    writeFileSync(join(root, 'ops', 'findings', 'f1.md'), '# one\n');
    wrk(['task', 't7', 'status=open', 'title=seven'], root);
    await until(() => seen.some((e) => e.t === 'changed' && e.what === 'findings') && seen.some((e) => e.t === 'changed' && e.what === 'board'));
    ws.close();
  });
});

describe('PTY broker', () => {
  it('attaches to a role, carries input and output, and detaches on close', async () => {
    const term = await openTerm('term:demo/sh');
    for (const junk of ['null', '[]', '"x"', '{"t":"r","c":"wide"}', 'not json']) term.ws.send(junk);
    term.ws.send(JSON.stringify({ t: 'i', d: 'echo sum-$((40+2))\r' }));
    await until(() => term.text().includes('sum-42'));
    term.ws.send(JSON.stringify({ t: 'r', c: 91, r: 27 }));
    await until(() => tmuxRaw(socket, ['display-message', '-p', '-t', '=demo__sh:', '#{window_width}x#{window_height}']).trim() === '91x27');
    expect((await roleOf('sh')).clients).toBe(1);
    term.ws.close();
    await until(async () => (await roleOf('sh')).clients === 0);
    expect((await roleOf('sh')).runtime).toBe('up');
  });

  it('gives two panels on two roles their own screens', async () => {
    const a = await openTerm('term:demo/sh');
    const b = await openTerm('term:demo/mgr');
    await until(() => b.text().includes('name=mgr'));
    a.ws.send(JSON.stringify({ t: 'i', d: 'echo only-in-sh\r' }));
    await until(() => a.text().includes('only-in-sh'));
    await sleep(300);
    expect(b.text()).not.toContain('only-in-sh');
    a.ws.close();
    b.ws.close();
  });

  it('tells the panel when the session ends', async () => {
    const term = await openTerm(`other:${socket}/scratch`);
    await sleep(300);
    tmuxRaw(socket, ['kill-session', '-t', '=scratch']);
    expect(await term.closed).toBe(1000);
    expect(term.text()).toContain('<<{"t":"exit"}>>');
  });

  it('keeps memory bounded when a pane floods and the browser reads slowly', async () => {
    const term = await openTerm('term:demo/sh');
    const raw = (term.ws as unknown as { _socket: { pause(): void; resume(): void } })._socket;
    const before = (await call('GET', '/api/health')).json.data.rss;
    raw.pause();
    term.ws.send(JSON.stringify({ t: 'i', d: 'yes 0123456789012345678901234567890123456789 | head -c 60000000; echo flood-end\r' }));
    await sleep(4000);
    const health = (await call('GET', '/api/health')).json.data;
    expect(health.maxBuffered).toBeLessThan(8 << 20);
    expect(health.rss - before).toBeLessThan(120 << 20);
    raw.resume();
    await until(() => term.text().includes('flood-end'), 60_000);
    term.ws.close();
  }, 90_000);
});

describe('read-only file views', () => {
  beforeAll(() => {
    writeFileSync(join(dir, 'secret.txt'), 'TOPSECRET\n');
    symlinkSync(join(dir, 'secret.txt'), join(root, 'ops', 'findings', 'link.md'));
    symlinkSync(dir, join(root, 'ops', 'findings', 'dirlink'));
    mkdirSync(join(root, 'ops', 'findings', 'sub'), { recursive: true });
    writeFileSync(join(root, 'ops', 'findings', 'sub', 'f2.md'), '# two\n');
    writeFileSync(join(root, 'ops', 'board', 'queue.jsonl'), '{"id":"t7","status":"open","title":"seven","priority":2}\nbroken\n{"id":"t7","status":"done"}\n');
  });

  it('folds the board with the shared engine', async () => {
    const res = await call('GET', '/api/workloads/demo/board');
    expect(res.json.data).toMatchObject({ rel: 'ops/board/queue.jsonl', malformed: 1, rows: [{ id: 't7', status: 'done', title: 'seven' }] });
  });

  it('lists and reads files inside a declared root only', async () => {
    const list = (await call('GET', '/api/workloads/demo/files/findings')).json.data.map((f: any) => f.path);
    expect(list).toEqual(['f1.md', 'sub/f2.md']);
    expect((await call('GET', '/api/workloads/demo/file/findings?path=sub/f2.md')).json.data.text).toBe('# two\n');
    writeFileSync(join(root, 'ops', 'findings', '.hidden.md'), 'TOPSECRET\n');
    for (const path of ['link.md', 'dirlink/secret.txt', '../board/queue.jsonl', '../../../secret.txt', '/etc/hostname', '.hidden.md']) {
      const res = await call('GET', `/api/workloads/demo/file/findings?path=${encodeURIComponent(path)}`);
      expect([403, 404]).toContain(res.status);
      expect(res.body).not.toContain('TOPSECRET');
    }
    expect((await call('GET', '/api/workloads/demo/files/nope')).status).toBe(404);
    expect((await call('GET', '/api/workloads/demo/files/reports')).status).toBe(404);
  });

  it('has no write route for project files', async () => {
    for (const method of ['PUT', 'POST', 'DELETE']) {
      expect((await call(method, '/api/workloads/demo/file/findings?path=f1.md', { body: { text: 'x' } })).status).toBe(404);
    }
  });

  it('stores layouts in the cockpit state folder', async () => {
    expect((await call('GET', '/api/layouts/user.demo')).json.data).toBeNull();
    expect((await call('PUT', '/api/layouts/user.demo', { body: { grid: 1 } })).status).toBe(200);
    expect((await call('GET', '/api/layouts/user.demo')).json.data).toEqual({ grid: 1 });
    expect((await call('PUT', '/api/layouts/..%2Fx', { body: {} })).status).toBe(400);
  });
});

describe('public bind', () => {
  it('accepts this machine\'s own names, still needs the token, and still refuses foreign hosts', async () => {
    const { createCockpit } = await import('../backend/src/server.js');
    const open = await createCockpit({ port: 0, token: TOKEN, pollMs: 60_000, staticDir: join(dir, 'no-frontend'), public: true, allowedHosts: ['box.lan'] });
    const saved = port;
    port = open.port;
    try {
      expect((open.app.server.address() as { address: string }).address).toBe('0.0.0.0');
      expect((await call('GET', '/api/session', { headers: { Host: `box.lan:${port}` } })).status).toBe(200);
      expect((await call('GET', '/api/session', { auth: false, headers: { Host: `box.lan:${port}` } })).status).toBe(401);
      expect((await call('GET', '/api/session', { headers: { Host: `evil.example:${port}` } })).status).toBe(403);
      const body = { verb: 'up', workload: 'nope', roles: [] };
      expect((await call('POST', '/api/lifecycle', { body, headers: { Host: `box.lan:${port}`, Origin: 'http://evil.example' } })).status).toBe(403);
    } finally {
      port = saved;
      await open.close();
    }
  });

  it('is off by default: a LAN name is a foreign host', async () => {
    expect((await call('GET', '/api/session', { headers: { Host: `box.lan:${port}` } })).status).toBe(403);
  });
});

describe('token guessing', () => {
  it('is rate limited without counting requests that carry no token', async () => {
    const { createCockpit } = await import('../backend/src/server.js');
    const other = await createCockpit({ port: 0, token: TOKEN, pollMs: 60_000, staticDir: join(dir, 'no-frontend') });
    const main = port;
    port = other.port; // its own instance, so the lockout does not reach the other tests
    try {
      let last = 0;
      for (let i = 0; i < 12; i++) last = (await call('GET', '/api/session', { headers: { Authorization: 'Bearer no' } })).status;
      expect(last).toBe(429);
      expect((await call('GET', '/api/session', { auth: false })).status).toBe(401);
    } finally {
      port = main;
      await other.close();
    }
  });
});

describe('stopping the backend', () => {
  it('leaves every role running', async () => {
    const term = await openTerm('term:demo/mgr');
    const before = tmuxRaw(socket, ['list-panes', '-a', '-F', '#{session_name} #{pane_pid}']);
    expect(before).toContain('demo__mgr');
    await cockpit.close();
    await term.closed;
    await sleep(300);
    expect(tmuxRaw(socket, ['list-panes', '-a', '-F', '#{session_name} #{pane_pid}'])).toBe(before);
  });
});
