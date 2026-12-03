import { existsSync, mkdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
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
  cockpit = await createCockpit({ port: 0, token: TOKEN, workloads: [file], pollMs: 300, staticDir: join(dir, 'no-frontend'), helpDir: join(dir, 'help') });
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
    expect(demo.roles[0]).toMatchObject({ titleSide: 'right', titleColor: null, borderColor: null, borderWidth: null, bgcolor: null });
    expect(demo).toMatchObject({ base: 'demo', siblings: [] });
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

  it('removes an other terminal, and never a role, through the remove call', async () => {
    wrk(['up', file, 'ask']);
    tmuxRaw(socket, ['new-session', '-d', '-s', 'spare', 'sleep', '600']);
    await until(async () => (await roleOf('ask')).runtime === 'up');
    const others = async (): Promise<string[]> => (await call('GET', '/api/workloads')).json.data.others.map((o: any) => o.session);
    await until(async () => (await others()).includes('spare'));
    const remove = (terminalId: unknown) => call('POST', '/api/terminals/remove', { body: { terminalId } });
    expect((await remove(`other:${socket}/nothing`)).status).toBe(404);
    expect((await remove((await roleOf('ask')).terminalId)).status).toBe(404);
    expect((await remove(7)).status).toBe(404);
    expect((await roleOf('ask')).runtime).toBe('up');
    const res = await remove(`other:${socket}/spare`);
    expect(res.status).toBe(200);
    expect(res.json.data.others.map((o: any) => o.session)).not.toContain('spare');
  });

  it('spins a new shell under other terminals, each with a free name', async () => {
    const spin = async (): Promise<any> => (await call('POST', '/api/terminals/new', { body: {} })).json.data;
    const first = await spin();
    const second = await spin();
    expect(first).toMatchObject({ session: 'sh-1', terminalId: `other:${socket}/sh-1` });
    expect(second).toMatchObject({ session: 'sh-2', terminalId: `other:${socket}/sh-2` });
    expect(second.snapshot.others.filter((o: any) => o.session.startsWith('sh-'))).toMatchObject([
      { session: 'sh-1', runtime: 'up' }, { session: 'sh-2', runtime: 'up' },
    ]);
    for (const made of [first, second]) {
      expect((await call('POST', '/api/terminals/remove', { body: { terminalId: made.terminalId } })).status).toBe(200);
    }
  });

  it('finds text in the history of a terminal with tmux, and leaves the program alone', async () => {
    tmuxRaw(socket, ['new-session', '-d', '-s', 'hist', '-x', '80', '-y', '10',
      'i=1; while [ $i -le 60 ]; do echo "row $i Needle; needle"; i=$((i+1)); done; echo ready; exec cat']);
    const id = `other:${socket}/hist`;
    const pane = (format: string): string => tmuxRaw(socket, ['display-message', '-p', '-t', '=hist:', format]).trim();
    await until(() => tmuxRaw(socket, ['capture-pane', '-p', '-t', '=hist:']).includes('ready'));
    const find = (body: unknown) => call('POST', '/api/terminals/find', { body });

    expect(pane('#{pane_in_mode}')).toBe('0');
    // lower case ignores case: two in each of the 60 rows; the count is of the whole history, not of the 10 rows shown
    const first = await find({ terminalId: id, step: 'first', query: 'needle' });
    expect(first.json).toMatchObject({ ok: true, data: { found: true, count: 120 } });
    expect(pane('#{pane_in_mode}|#{search_present}')).toBe('1|1');
    expect(pane('#{copy_cursor_line}')).toBe('row 60 Needle; needle');
    // older moves up the history, newer comes back down
    const at = (): string => pane('#{scroll_position}/#{copy_cursor_y}/#{copy_cursor_x}');
    const start = at();
    expect((await find({ terminalId: id, step: 'older', query: 'needle' })).json.data).toEqual({ found: true, count: null });
    expect(at()).not.toBe(start);
    expect((await find({ terminalId: id, step: 'newer', query: 'needle' })).json.data.found).toBe(true);
    expect(at()).toBe(start);
    // a capital letter makes it exact; a closing semicolon is text, not the end of a tmux command
    expect((await find({ terminalId: id, step: 'first', query: 'Needle;' })).json.data).toEqual({ found: true, count: 60 });
    expect(pane('#{search_match}')).toBe('Needle;');
    expect((await find({ terminalId: id, step: 'first', query: 'row 7 ' })).json.data).toEqual({ found: true, count: 1 });
    expect(pane('#{copy_cursor_line}')).toBe('row 7 Needle; needle');
    expect((await find({ terminalId: id, step: 'first', query: 'absent' })).json.data).toEqual({ found: false, count: null });
    // a step after the pane left the copy mode starts the search again
    tmuxRaw(socket, ['send-keys', '-t', '=hist:', '-X', 'cancel']);
    expect((await find({ terminalId: id, step: 'older', query: 'needle' })).json.data).toEqual({ found: true, count: 120 });
    // close goes back to the live screen, twice without harm; the program got no key and still runs
    expect((await find({ terminalId: id, step: 'close' })).status).toBe(200);
    expect(pane('#{pane_in_mode}')).toBe('0');
    expect((await find({ terminalId: id, step: 'close' })).status).toBe(200);
    expect(pane('#{pane_dead}|#{pane_current_command}')).toBe('0|cat');
    expect(tmuxRaw(socket, ['capture-pane', '-p', '-t', '=hist:']).trimEnd().endsWith('ready')).toBe(true);

    expect((await find({ terminalId: id, step: 'first', query: '' })).status).toBe(400);
    expect((await find({ terminalId: id, step: 'first', query: 'a\nb' })).status).toBe(400);
    expect((await find({ terminalId: id, step: 'first', query: 'x'.repeat(201) })).status).toBe(400);
    expect((await find({ terminalId: id, step: 'first' })).status).toBe(400);
    expect((await find({ terminalId: id, step: 'sideways', query: 'needle' })).status).toBe(400);
    expect((await find({ terminalId: `other:${socket}/nothing`, step: 'first', query: 'needle' })).status).toBe(404);
    expect((await find({ terminalId: 7, step: 'first', query: 'needle' })).status).toBe(404);
    expect((await find(null)).status).toBe(400);
    expect(pane('#{pane_in_mode}')).toBe('0');
    expect((await call('POST', '/api/terminals/find', { body: { terminalId: id, step: 'first', query: 'needle' }, auth: false })).status).toBe(401);
    tmuxRaw(socket, ['kill-session', '-t', '=hist']);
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

  it('gives a page that connects the picture of that moment, not the one of the last poll', async () => {
    const { createCockpit } = await import('../backend/src/server.js');
    // A cockpit that will not poll again while this test runs: what it has is from its start.
    const slow = await createCockpit({ port: 0, token: TOKEN, workloads: [file], pollMs: 600_000, staticDir: join(dir, 'no-frontend'), helpDir: join(dir, 'help') });
    const was = port;
    try {
      port = slow.port;
      const ask = (snapshot: any): string => snapshot.workloads.find((w: any) => w.id === 'demo').roles.find((r: any) => r.id === 'ask').runtime;
      expect(wrk(['up', file, 'ask']).code).toBe(0); // from a shell: the cockpit is not told
      const ws = socketTo('/ws/events');
      const first = await new Promise<any>((r) => ws.once('message', (d) => r(JSON.parse(String(d)))));
      ws.close();
      expect(first.t).toBe('snapshot');
      expect(ask(first.data)).toBe('up');
      wrk(['down', file, 'ask']);
      expect(ask((await call('GET', '/api/workloads')).json.data)).toBe('missing');
    } finally {
      port = was;
      await slow.close();
    }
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

  it('marks a role that shows a question as waiting for the human, and clears it after the answer', async () => {
    const ask = async () => (await call('GET', '/api/workloads')).json.data.workloads.find((w: any) => w.id === 'demo').roles.find((r: any) => r.id === 'ask');
    wrk(['up', file, 'ask']);
    await until(async () => (await ask()).runtime === 'up');
    expect((await ask()).attention).toBeNull();
    for (const line of ['Do you want to proceed?', '❯ 1. Yes', '  2. No']) tmuxRaw(socket, ['send-keys', '-t', '=demo__ask:', '-l', line + '\n']);
    await until(async () => (await ask()).attention === 'Do you want to proceed?');
    tmuxRaw(socket, ['send-keys', '-t', '=demo__ask:', '-l', 'ok, done\n'.repeat(45)]);
    await until(async () => (await ask()).attention === null);
    wrk(['down', file, 'ask']);
    await until(async () => (await ask()).runtime === 'missing');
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
    expect(res.json.data).toMatchObject({ lines: 3, skipped: [2] });
    expect(res.json.data.group).toEqual(['demo']); // no workspace group: the board is not shared
    // what the panel's sort and front filter go by
    expect(res.json.data).toMatchObject({ statusEnum: expect.arrayContaining(['open', 'done']), frontField: 'target' });
    // the time is the file's own, not the time of the request
    expect(res.json.data.mtime).toBe(statSync(join(root, 'ops', 'board', 'queue.jsonl')).mtimeMs);
  });

  it('serves the flow of a workload, with what the board and folders hold', async () => {
    const res = await call('GET', '/api/workloads/demo/flow');
    expect(res.status).toBe(200);
    const node = (id: string) => res.json.data.nodes.find((n: any) => n.id === id);
    expect(node('board').counts).toEqual({ done: 1 });
    expect(node('folder:findings').files).toBe(2); // the links out of the folder are not counted
    expect(res.json.data.edges.some((e: any) => e.kind === 'message')).toBe(true);
    expect((await call('GET', '/api/workloads/nope/flow')).status).toBe(404);
    expect((await call('GET', '/api/workloads/demo/flow', { auth: false })).status).toBe(401);
  });

  it('serves the roles of a workload as they are defined', async () => {
    const res = await call('GET', '/api/workloads/demo/roles');
    expect(res.status).toBe(200);
    const role = (id: string) => res.json.data.roles.find((r: any) => r.id === id);
    expect(role('mgr')).toMatchObject({ kind: 'claude', pin: true, promptRef: 'builtin:mgr', promptSource: 'builtin', permissionMode: 'acceptEdits' });
    expect(role('ask').tools).toEqual(['Read', 'Grep']);
    expect(role('wrk-beta')).toMatchObject({ front: 'beta', defaultUp: false });
    expect(role('sh')).toMatchObject({ kind: 'shell', command: 'exec sh', prompt: null });
    expect(role('mgr').prompt.length).toBeGreaterThan(50);
    expect((await call('GET', '/api/workloads/nope/roles')).status).toBe(404);
    expect((await call('GET', '/api/workloads/demo/roles', { auth: false })).status).toBe(401);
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

  it('searches the state folders, and only them', async () => {
    const search = (q: string, opts = {}): Promise<Res> => call('GET', `/api/workloads/demo/search?${q}`, opts);
    const found = (await search('q=TWO')).json;
    expect(found).toMatchObject({ ok: true, data: { query: 'TWO', roots: ['findings'], total: 1, truncated: [] } });
    expect(found.data.files).toEqual([{ root: 'findings', path: 'sub/f2.md', more: false,
      matches: [{ line: 1, text: '# two', hits: [[2, 5]], cutStart: false, cutEnd: false }] }]);
    expect((await search('q=two%20')).json.data.total).toBe(1);
    // the links out of the folder and the hidden file hold this word; the ledger is no state folder
    const secret = await search('q=topsecret');
    expect(secret.json.data).toMatchObject({ total: 0, files: [] });
    expect(secret.body).not.toContain('TOPSECRET');
    expect((await search('q=seven')).json.data.total).toBe(0);
    // a pattern is text
    expect((await search(`q=${encodeURIComponent('(a+)+$')}`)).json.data.total).toBe(0);
    expect((await search(`q=${encodeURIComponent('.*')}`)).json.data.total).toBe(0);

    for (const q of ['', 'q=', 'q=a', `q=${'x'.repeat(201)}`, 'q=two&q=two', 'q=a%0Ab']) expect((await search(q)).status).toBe(400);
    expect((await search('q=two', { auth: false })).status).toBe(401);
    expect((await search('q=two', { headers: { Authorization: 'Bearer wrong' } })).status).toBe(401);
    expect((await call('GET', '/api/workloads/nope/search?q=two')).status).toBe(404);
    expect((await call('POST', '/api/workloads/demo/search?q=two', { body: {} })).status).toBe(404);
  });

  it('cuts a search with many matches short and says so', async () => {
    const many = join(root, 'ops', 'findings', 'many');
    mkdirSync(many);
    for (let i = 0; i < 12; i += 1) writeFileSync(join(many, `m${String(i).padStart(2, '0')}.md`), 'needle in a line\n'.repeat(30));
    try {
      const res = (await call('GET', '/api/workloads/demo/search?q=needle')).json.data;
      expect(res.total).toBe(200);
      expect(res.files).toHaveLength(10);
      expect(res.files.every((f: any) => f.matches.length === 20 && f.more)).toBe(true);
      expect(res.truncated).toEqual(['perFile', 'matches']);
    } finally {
      rmSync(many, { recursive: true });
    }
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

  it('keeps several named layouts per workload', async () => {
    const base = '/api/named-layouts/named-t';
    const wide = { grid: { root: 'w' }, panels: { 'term:a': {} }, hidden: [{ id: 'term:b', panel: {}, spot: {} }] };
    expect((await call('GET', base)).json.data).toEqual([]);
    const first = await call('PUT', base, { body: { name: '  Wide  view ', layout: wide } });
    expect(first.status).toBe(200);
    expect(first.json.data).toEqual([{ name: 'Wide view', at: expect.any(Number) }]);
    expect((await call('PUT', base, { body: { name: 'Narrow', layout: { panels: { n: {} } } } })).json.data.map((l: { name: string }) => l.name)).toEqual(['Wide view', 'Narrow']);
    // The layout comes back as it was stored, the hidden panels with it.
    expect((await call('GET', `${base}/layout?name=${encodeURIComponent('wide view')}`)).json.data).toEqual(wide);
    expect((await call('GET', `${base}/layout?name=nope`)).status).toBe(404);

    // A name that exists is only replaced when that is asked for.
    const again = await call('PUT', base, { body: { name: 'wide view', layout: { panels: { other: {} } } } });
    expect(again.status).toBe(409);
    expect(again.json.error).toMatch(/already exists/);
    expect((await call('GET', `${base}/layout?name=Wide%20view`)).json.data).toEqual(wide);
    expect((await call('PUT', base, { body: { name: 'wide view', layout: { panels: { other: {} } }, overwrite: true } })).status).toBe(200);
    expect((await call('GET', `${base}/layout?name=Wide%20view`)).json.data).toEqual({ panels: { other: {} } });

    for (const body of [{ name: '', layout: {} }, { name: 'x'.repeat(41), layout: {} }, { name: 'ok' }, { name: 'ok', layout: [] }, null]) {
      expect((await call('PUT', base, { body: body ?? undefined })).status).toBe(400);
    }

    expect((await call('POST', `${base}/rename`, { body: { from: 'Narrow', to: 'Wide View' } })).status).toBe(409);
    expect((await call('POST', `${base}/rename`, { body: { from: 'Narrow', to: ' ' } })).status).toBe(400);
    expect((await call('POST', `${base}/rename`, { body: { from: 'gone', to: 'x' } })).status).toBe(404);
    expect((await call('POST', `${base}/rename`, { body: { from: 'narrow', to: 'Slim / 2' } })).json.data.map((l: { name: string }) => l.name)).toEqual(['Wide view', 'Slim / 2']);

    const order = async (body: object) => call('POST', `${base}/reorder`, { body });
    expect((await order({ name: 'Slim / 2', direction: -1 })).json.data.map((l: { name: string }) => l.name)).toEqual(['Slim / 2', 'Wide view']);
    expect((await call('GET', base)).json.data.map((l: { name: string }) => l.name)).toEqual(['Slim / 2', 'Wide view']);
    expect((await order({ name: 'Slim / 2', direction: -1 })).status).toBe(400); // already first
    expect((await order({ name: 'Slim / 2', direction: 2 })).status).toBe(400);
    expect((await order({ name: 'gone', direction: 1 })).status).toBe(404);
    expect((await order({ name: 'slim / 2', direction: 1 })).json.data.map((l: { name: string }) => l.name)).toEqual(['Wide view', 'Slim / 2']);

    expect((await call('POST', `${base}/remove`, { body: { name: 'gone' } })).status).toBe(404);
    expect((await call('POST', `${base}/remove`, { body: { name: 'Wide view' } })).json.data.map((l: { name: string }) => l.name)).toEqual(['Slim / 2']);
    expect(JSON.parse(readFileSync(join(dir, 'state', 'layouts', 'named.named-t.json'), 'utf8')).layouts).toHaveLength(1);

    expect((await call('GET', '/api/named-layouts/..%2Fx')).status).toBe(400);
    expect((await call('GET', base, { auth: false })).status).toBe(401);
  });

  it('does not lose a save when several arrive at once', async () => {
    const base = '/api/named-layouts/named-many';
    const all = await Promise.all(Array.from({ length: 8 }, (_, i) => call('PUT', base, { body: { name: `l${i}`, layout: { panels: { [i]: {} } } } })));
    expect(all.every((r) => r.status === 200)).toBe(true);
    expect((await call('GET', base)).json.data).toHaveLength(8);
  });

  it('takes over the one layout saved before layouts had names', async () => {
    const old = { grid: { root: 'o' }, panels: { 'term:a': {} }, hidden: [{ id: 'term:b' }] };
    expect((await call('PUT', '/api/layouts/user.named-old', { body: old })).status).toBe(200);
    expect((await call('GET', '/api/named-layouts/named-old')).json.data).toEqual([{ name: 'Saved layout', at: expect.any(Number) }]);
    expect((await call('GET', '/api/named-layouts/named-old/layout?name=Saved%20layout')).json.data).toEqual(old);
    // Once only: deleted, it does not come back, and the old file is left alone.
    expect((await call('POST', '/api/named-layouts/named-old/remove', { body: { name: 'Saved layout' } })).json.data).toEqual([]);
    expect((await call('GET', '/api/named-layouts/named-old')).json.data).toEqual([]);
    expect((await call('GET', '/api/layouts/user.named-old')).json.data).toEqual(old);
  });

  it('says so when the file of named layouts is damaged, and leaves it alone', async () => {
    const damaged = join(dir, 'state', 'layouts', 'named.named-bad.json');
    writeFileSync(damaged, '{ not json');
    const res = await call('GET', '/api/named-layouts/named-bad');
    expect(res.status).toBe(500);
    expect(res.json.error).toMatch(/cannot be read/);
    expect((await call('PUT', '/api/named-layouts/named-bad', { body: { name: 'x', layout: {} } })).status).toBe(500);
    expect(readFileSync(damaged, 'utf8')).toBe('{ not json');
  });
});

describe('help pages', () => {
  it('lists the pages in reading order and serves one, confined to the help folder', async () => {
    const help = join(dir, 'help');
    mkdirSync(join(help, 'guide'), { recursive: true });
    mkdirSync(join(help, '.git'), { recursive: true });
    writeFileSync(join(help, 'zebra.md'), 'no heading here\n');
    writeFileSync(join(help, 'index.md'), '# The manual\n\nSee [guide](guide/one.md).\n');
    writeFileSync(join(help, 'getting-started.md'), '# Start\n');
    writeFileSync(join(help, 'guide', 'one.md'), '# Page one\n');
    writeFileSync(join(help, 'notes.txt'), 'not a page\n');
    writeFileSync(join(help, '.git', 'config.md'), 'HELPSECRET\n');
    writeFileSync(join(dir, 'help-secret.md'), 'HELPSECRET\n');
    symlinkSync(join(dir, 'help-secret.md'), join(help, 'link.md'));
    symlinkSync(dir, join(help, 'out'));
    symlinkSync(join(help, '.git', 'config.md'), join(help, 'inner.md'));

    const tree = await call('GET', '/api/help/tree');
    expect(tree.json.data).toEqual([
      { path: 'index.md', title: 'The manual' },
      { path: 'getting-started.md', title: 'Start' },
      { path: 'zebra.md', title: 'zebra' },
      { path: 'guide/one.md', title: 'Page one' },
    ]);
    const doc = (await call('GET', '/api/help/doc?path=guide/one.md')).json.data;
    expect(doc).toEqual({ path: 'guide/one.md', title: 'Page one', text: '# Page one\n' });

    for (const path of ['link.md', 'inner.md', 'out/help-secret.md', '../help-secret.md', 'guide/../../help-secret.md', '/etc/hostname', '.git/config.md', 'notes.txt', 'guide', '']) {
      const res = await call('GET', `/api/help/doc?path=${encodeURIComponent(path)}`);
      expect([400, 403, 404]).toContain(res.status);
      expect(res.body).not.toContain('HELPSECRET');
    }
    expect((await call('GET', '/api/help/doc')).status).toBe(400);
    expect((await call('GET', '/api/help/tree', { auth: false })).status).toBe(401);
    expect((await call('PUT', '/api/help/doc?path=index.md', { body: { text: 'x' } })).status).toBe(404);
  });

  it('ships a manual whose pages all load and whose links all resolve', async () => {
    const { createCockpit } = await import('../backend/src/server.js');
    const real = await createCockpit({ port: 0, token: TOKEN, pollMs: 60_000, staticDir: join(dir, 'no-frontend') });
    const get = (path: string): Promise<any> => new Promise((resolvePromise, reject) => {
      http.get({ host: '127.0.0.1', port: real.port, path, headers: { Host: `127.0.0.1:${real.port}`, Authorization: BEARER } }, (res) => {
        let body = '';
        res.on('data', (c) => (body += c));
        res.on('end', () => resolvePromise(JSON.parse(body)));
      }).on('error', reject);
    });
    try {
      const pages: { path: string; title: string }[] = (await get('/api/help/tree')).data;
      const paths = new Set(pages.map((p) => p.path));
      expect(paths.has('index.md')).toBe(true);
      for (const page of pages) {
        const doc = (await get(`/api/help/doc?path=${encodeURIComponent(page.path)}`)).data;
        expect(doc.text.startsWith('# ')).toBe(true);
        const base = page.path.split('/').slice(0, -1);
        for (const [, href] of doc.text.matchAll(/\]\(([^)\s]+)\)/g)) {
          if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('#')) continue;
          const parts = [...base];
          for (const seg of href.split('#')[0].split('/')) {
            if (seg === '..') expect(parts.pop(), `${page.path} links out of the manual: ${href}`).toBeDefined();
            else if (seg !== '.' && seg !== '') parts.push(seg);
          }
          expect(paths.has(parts.join('/')), `${page.path} links to ${href}`).toBe(true);
        }
      }
    } finally {
      await real.close();
    }
  });
});

describe('config layers', () => {
  const local = join(dir, 'config', 'config.yaml');
  const general = join(dir, 'general', 'solwrk.yaml');
  const put = (body: unknown): Promise<Res> => call('PUT', '/api/config/doc', { body });
  const doc = async (layer: string, id: string): Promise<Res> => call('GET', `/api/config/doc?layer=${layer}&id=${encodeURIComponent(id)}`);

  it('lists the general file, the local file and every workload file', async () => {
    const tree = (await call('GET', '/api/config/tree')).json.data;
    expect(tree.map((e: any) => [e.layer, e.id, e.exists, e.form])).toEqual([
      ['general', 'solwrk.yaml', false, 'settings'], ['general', 'colors.yaml', false, 'colors'], ['local', 'config.yaml', false, 'settings'], ['local', 'shortcuts.yaml', false, 'shortcuts'],
      ['workload', file, true, 'workload'],
    ]);
    expect((await call('GET', '/api/config/tree', { auth: false })).status).toBe(401);
    expect((await call('PUT', '/api/config/doc', { auth: false, body: { layer: 'local', id: 'config.yaml', text: '', sha: null } })).status).toBe(401);
  });

  it('offers the models of both sources, to a signed-in caller only', async () => {
    expect((await call('GET', '/api/models', { auth: false })).status).toBe(401);
    const view = (await call('GET', '/api/models')).json.data;
    expect(view).toMatchObject({ source: 'claude', localModel: '' });
    expect(view.claude).toMatchObject({ listed: false, error: null }); // no API key here: the built-in names
    expect(view.claude.models).toContain('opus');
    expect(view.local.url).toBe('http://127.0.0.1:11434'); // the default; whether a server answers there is this host's matter
    expect(Array.isArray(view.local.models)).toBe(true);
  });

  it('keeps the keyboard shortcuts in a local file: checked on save, in force at once, the defaults when it is broken', async () => {
    const keys = join(dir, 'config', 'shortcuts.yaml');
    const inForce = async (): Promise<any> => (await call('GET', '/api/shortcuts')).json.data;
    expect((await call('GET', '/api/shortcuts', { auth: false })).status).toBe(401);
    const defaults = await inForce();
    expect(defaults.errors).toEqual([]);
    expect(defaults.bindings['terminal.find']).toEqual(['Ctrl+Shift+F']);
    expect(defaults.bindings['palette.open']).toEqual(['Ctrl+Shift+K']);
    const empty = (await doc('local', 'shortcuts.yaml')).json.data;
    expect(empty).toMatchObject({ exists: false, text: '', sha: null, form: 'shortcuts', label: 'Keyboard shortcuts' });

    // refused: a malformed combo, a key without a modifier, a combo the browser keeps, an unknown command, one combo twice, a taken default
    for (const text of [
      'bindings: { view.help: "Ctrl+" }\n', 'bindings: { view.help: h }\n', 'bindings: { view.help: Ctrl+T }\n', 'bindings: { no.such: Ctrl+Alt+H }\n',
      'bindings: { view.help: Ctrl+Alt+H, view.config: Ctrl+Alt+H }\n', 'bindings: { view.help: Ctrl+Shift+K }\n', 'bindings: [a]\n', 'other: 1\n', 'bindings: {\n',
    ]) {
      const refused = await put({ layer: 'local', id: 'shortcuts.yaml', text, sha: null });
      expect(refused.status, text).toBe(422);
      expect((await call('POST', '/api/config/check', { body: { layer: 'local', id: 'shortcuts.yaml', text } })).json.data.problem, text).not.toBeNull();
    }
    expect(existsSync(keys)).toBe(false);

    const text = '# mine\nbindings:\n  view.help: [ctrl+alt+h]\n  palette.open: Ctrl+Shift+Space\n  panel.hide: []\n';
    const saved = await put({ layer: 'local', id: 'shortcuts.yaml', text, sha: null });
    expect(saved.status).toBe(200);
    expect(readFileSync(keys, 'utf8')).toBe(text);
    expect(statSync(keys).mode & 0o777).toBe(0o600);
    const now = await inForce();
    expect(now.errors).toEqual([]);
    expect(now.bindings).toMatchObject({ 'view.help': ['Ctrl+Alt+H'], 'palette.open': ['Ctrl+Shift+Space'], 'panel.hide': [], 'terminal.find': ['Ctrl+Shift+F'] });
    expect((await put({ layer: 'local', id: 'shortcuts.yaml', text: '', sha: null })).status).toBe(409); // based on an older version

    // edited by hand into something wrong: the good entries count, the wrong one is named
    writeFileSync(keys, 'bindings:\n  view.help: Ctrl+Alt+H\n  view.config: x\n');
    const part = await inForce();
    expect(part.bindings['view.help']).toEqual(['Ctrl+Alt+H']);
    expect(part.bindings['view.config']).toEqual([]);
    expect(part.errors).toHaveLength(1);
    // not YAML at all, or not a file: the defaults, and the cockpit is told why
    writeFileSync(keys, 'bindings: {\n');
    const broken = await inForce();
    expect(broken.bindings).toEqual(defaults.bindings);
    expect(broken.errors[0]).toMatch(/shortcuts\.yaml is not used/);
    rmSync(keys);
    symlinkSync(join(dir, 'config', 'token'), keys);
    expect((await inForce()).bindings).toEqual(defaults.bindings);
    expect((await doc('local', 'shortcuts.yaml')).status).toBe(403);
    rmSync(keys);
    expect(await inForce()).toEqual(defaults);
  });

  it('saves a settings layer only when it is valid and unchanged underneath, and applies it at once', async () => {
    const second = makeProject(join(dir, 'two'), readFileSync(file, 'utf8').replace('name: demo', 'name: second'));
    for (const text of ['poll_ms: 5\n', 'nope: 1\n', 'workloads: [a\n', 'extra_sockets: "x"\n']) {
      expect((await put({ layer: 'local', id: 'config.yaml', text, sha: null })).status).toBe(422);
    }
    expect(existsSync(local)).toBe(false);

    const text = `# this host\nworkloads: ["${second}"]\nterminal_font_size: 15\n`;
    const saved = await put({ layer: 'local', id: 'config.yaml', text, sha: null });
    expect(saved.status).toBe(200);
    expect(readFileSync(local, 'utf8')).toBe(text);
    expect(statSync(local).mode & 0o777).toBe(0o600);
    expect((await call('GET', '/api/settings')).json.data).toEqual({ terminal_font_size: 15, terminal_scrollback: 2000 });
    expect((await call('GET', '/api/workloads')).json.data.workloads.map((w: any) => w.id)).toEqual(['demo', 'second']);

    // a save based on an older version of the file is refused
    expect((await put({ layer: 'local', id: 'config.yaml', text: '', sha: null })).status).toBe(409);
    expect((await put({ layer: 'local', id: 'config.yaml', text: '', sha: 'f'.repeat(64) })).status).toBe(409);

    // the general layer is the other file; the local layer sees its values as inherited
    expect((await put({ layer: 'general', id: 'solwrk.yaml', text: 'terminal_scrollback: 500\nterminal_font_size: 11\n', sha: null })).status).toBe(200);
    expect(readFileSync(general, 'utf8')).toContain('terminal_scrollback: 500');
    expect((await call('GET', '/api/settings')).json.data).toEqual({ terminal_font_size: 15, terminal_scrollback: 500 });
    expect((await doc('local', 'config.yaml')).json.data.inherited).toMatchObject({ terminal_font_size: 11, terminal_scrollback: 500, poll_ms: 2000 });

    // back to nothing set, so the later tests see the workload they started with
    expect((await put({ layer: 'local', id: 'config.yaml', text: '', sha: saved.json.data.sha })).status).toBe(200);
    expect((await call('GET', '/api/workloads')).json.data.workloads.map((w: any) => w.id)).toEqual(['demo']);
  });

  it('reaches no file but YAML files of the config folder, and never the token', async () => {
    writeFileSync(join(dir, 'config', 'token'), 'TOPSECRET\n');
    writeFileSync(join(dir, 'config', 'notes.yaml'), 'a: 1\n');
    symlinkSync(join(dir, 'config', 'token'), join(dir, 'config', 'leak.yaml'));
    const tree = (await call('GET', '/api/config/tree')).json.data.filter((e: any) => e.layer === 'local').map((e: any) => e.id);
    expect(tree).toEqual(['config.yaml', 'shortcuts.yaml', 'notes.yaml']);
    expect((await doc('local', 'notes.yaml')).json.data).toMatchObject({ text: 'a: 1\n', form: null });
    for (const id of ['token', '../config/token', 'leak.yaml', '/etc/hostname', '.hidden.yaml', 'missing.yaml', 'a/b.yaml']) {
      const read = await doc('local', id);
      expect([400, 403, 404]).toContain(read.status);
      expect(read.body).not.toContain('TOPSECRET');
      expect([400, 403, 404]).toContain((await put({ layer: 'local', id, text: 'x: 1\n', sha: null })).status);
    }
    expect(readFileSync(join(dir, 'config', 'token'), 'utf8')).toBe('TOPSECRET\n');
    expect((await doc('general', 'other.yaml')).status).toBe(404);
    expect((await doc('nope', 'x.yaml')).status).toBe(400);
  });

  it('edits a workload file the registry knows, and refuses one that would not load', async () => {
    const before = readFileSync(file, 'utf8');
    const got = (await doc('workload', file)).json.data;
    expect(got).toMatchObject({ text: before, form: 'workload', error: null, label: 'demo' });

    const broken = await put({ layer: 'workload', id: file, text: before.replace('builtin:ask', 'builtin:no-such-role'), sha: got.sha });
    expect(broken.status).toBe(422);
    expect(broken.json.error).toMatch(/^workload\.yaml:\d+: /);
    expect((await call('POST', '/api/config/check', { body: { layer: 'workload', id: file, text: 'name: demo\n' } })).json.data.problem).toContain('roles');
    expect((await call('POST', '/api/config/check', { body: { layer: 'workload', id: file, text: before } })).json.data.problem).toBeNull();
    expect(readFileSync(file, 'utf8')).toBe(before);

    const next = `${before}  - { id: extra, kind: shell, default_up: false }  # added in the cockpit\n`;
    const saved = await put({ layer: 'workload', id: file, text: next, sha: got.sha });
    expect(saved.status).toBe(200);
    expect(readFileSync(file, 'utf8')).toBe(next);
    expect(await roleOf('extra')).toMatchObject({ kind: 'shell', runtime: 'missing' });
    expect((await put({ layer: 'workload', id: file, text: before, sha: got.sha })).status).toBe(409);
    expect((await put({ layer: 'workload', id: file, text: before, sha: saved.json.data.sha })).status).toBe(200);
    expect(await roleOf('extra')).toBeUndefined();

    // a setting may name any path as a workload file; that must not open the token or a non-YAML file
    const token = join(dir, 'config', 'token');
    symlinkSync(token, join(dir, 'tokenlink.yaml'));
    const local = await doc('local', 'config.yaml');
    const named = await put({ layer: 'local', id: 'config.yaml', sha: local.json.data.sha, text: `workloads: ["${token}", "${join(dir, 'tokenlink.yaml')}", "${join(dir, 'config', 'notes.yaml')}", /etc/hostname]\n` });
    expect(named.status).toBe(200);
    expect((await call('GET', '/api/config/tree')).json.data.filter((e: any) => e.layer === 'workload').map((e: any) => e.id)).toEqual([file]);
    for (const id of [token, join(dir, 'tokenlink.yaml'), join(dir, 'config', 'notes.yaml')]) {
      const read = await doc('workload', id);
      expect(read.status).toBe(404);
      expect(read.body).not.toContain('TOPSECRET');
      expect((await put({ layer: 'workload', id, text: before, sha: null })).status).toBe(404);
    }
    expect(readFileSync(token, 'utf8')).toBe('TOPSECRET\n');
    expect((await put({ layer: 'local', id: 'config.yaml', text: '', sha: named.json.data.sha })).status).toBe(200);
    const aliases = `a: &a [x]\nb: [${Array(150).fill('*a').join(', ')}]\n`;
    expect((await call('POST', '/api/config/check', { body: { layer: 'local', id: 'config.yaml', text: aliases } })).json.data.problem).toMatch(/alias/i);

    for (const id of ['/etc/hostname', join(root, 'ops', 'board', 'queue.jsonl'), join(dir, 'config', 'token')]) {
      expect((await doc('workload', id)).status).toBe(404);
      expect((await put({ layer: 'workload', id, text: before, sha: null })).status).toBe(404);
    }
  });
});

describe('new workloads', () => {
  const post = (body: unknown): Promise<Res> => call('POST', '/api/config/workload', { body });
  const ids = async (): Promise<string[]> => (await call('GET', '/api/workloads')).json.data.workloads.map((w: any) => w.id);

  it('creates a workload from each starting point, in the configured folder or a given one', async () => {
    const teams = join(dir, 'teams');
    const local = (await call('GET', '/api/config/doc?layer=local&id=config.yaml')).json.data;
    expect((await call('PUT', '/api/config/doc', { body: { layer: 'local', id: 'config.yaml', text: `workloads_dir: "${teams}"\n`, sha: local.sha } })).status).toBe(200);
    const info = (await call('GET', '/api/config/new')).json.data;
    expect(info.dir).toBe(teams);
    expect(info.templates.map((t: any) => t.id)).toEqual(['team', 'solo', 'shell']);

    for (const template of ['team', 'solo', 'shell']) {
      const made = await post({ name: `new-${template}`, template });
      expect(made.status).toBe(200);
      expect(made.json.data).toMatchObject({ layer: 'workload', id: join(teams, `new-${template}`, 'workload.yaml'), label: `new-${template}`, error: null });
    }
    expect(await ids()).toEqual(['demo', 'new-shell', 'new-solo', 'new-team']);
    expect(readFileSync(join(teams, 'new-team', 'workload.yaml'), 'utf8')).toContain('name: new-team');

    mkdirSync(join(dir, 'elsewhere'));
    expect((await post({ name: 'far', template: 'shell', dir: join(dir, 'elsewhere') })).json.data.id).toBe(join(dir, 'elsewhere', 'far', 'workload.yaml'));
  });

  it('never overwrites, never invents folders, and stays out of its own folders', async () => {
    expect((await post({ name: 'new-team', template: 'shell' })).status).toBe(409); // listed already
    mkdirSync(join(dir, 'teams', 'taken'));
    expect((await post({ name: 'taken', template: 'shell' })).status).toBe(409); // the folder exists
    expect(existsSync(join(dir, 'teams', 'taken', 'workload.yaml'))).toBe(false);
    expect((await post({ name: 'x', template: 'shell', dir: join(dir, 'no', 'such') })).status).toBe(404);
    expect(existsSync(join(dir, 'no'))).toBe(false);
    expect((await post({ name: 'x', template: 'shell', dir: 'relative/path' })).status).toBe(400);
    expect((await post({ name: 'x', template: 'shell', dir: join(dir, 'config') })).status).toBe(403);
    expect((await post({ name: 'x', template: 'shell', dir: join(dir, 'state') })).status).toBe(403);
    for (const name of ['', '../x', 'a/b', 'a b', 'x'.repeat(41)]) expect((await post({ name, template: 'shell' })).status).toBe(400);
    expect((await post({ name: 'x', template: 'nope' })).status).toBe(400);
    expect((await call('POST', '/api/config/workload', { auth: false, body: { name: 'y', template: 'shell' } })).status).toBe(401);
  });

  it('adds an existing workload file only if it loads', async () => {
    const other = makeProject(join(dir, 'three'), readFileSync(file, 'utf8').replace('name: demo', 'name: third'));
    expect((await post({ mode: 'add', file: other })).json.data).toMatchObject({ id: other, label: 'third' });
    expect(await ids()).toContain('third');
    writeFileSync(join(dir, 'plain.yaml'), 'a: 1\n');
    expect((await post({ mode: 'add', file: join(dir, 'plain.yaml') })).status).toBe(422);
    const twin = makeProject(join(dir, 'four'), readFileSync(file, 'utf8'));
    expect((await post({ mode: 'add', file: twin })).status).toBe(409); // a second "demo"
    for (const bad of [join(dir, 'config', 'token'), join(dir, 'tokenlink.yaml'), join(dir, 'missing.yaml'), 'rel.yaml', '/etc/hostname']) {
      const res = await post({ mode: 'add', file: bad });
      expect([400, 404]).toContain(res.status);
      expect(res.body).not.toContain('TOPSECRET');
    }
  });
});

describe('browsing the host for a workload file', () => {
  const browse = (d?: string): Promise<Res> => call('GET', `/api/config/browse${d === undefined ? '' : `?dir=${encodeURIComponent(d)}`}`);

  it('lists folders first, then YAML files, without hidden entries or other files', async () => {
    const root = join(dir, 'browse');
    mkdirSync(join(root, 'sub'), { recursive: true });
    mkdirSync(join(root, '.hidden'));
    writeFileSync(join(root, 'b.yaml'), 'a: 1\n');
    writeFileSync(join(root, 'A.yml'), 'a: 1\n');
    writeFileSync(join(root, 'notes.txt'), 'x');
    writeFileSync(join(root, '.secret.yaml'), 'x');
    const res = await browse(root);
    expect(res.status).toBe(200);
    expect(res.json.data.dir).toBe(root);
    expect(res.json.data.parent).toBe(dir);
    expect(res.json.data.entries.map((e: any) => [e.name, e.folder])).toEqual([['sub', true], ['A.yml', false], ['b.yaml', false]]);
    expect(res.json.data.entries[0].path).toBe(join(root, 'sub'));
    expect(res.json.data.more).toBe(false);
  });

  it('starts at solWrk\'s own folder, goes home on ~, and refuses what is not a folder', async () => {
    const start = await browse();
    expect(start.status).toBe(200);
    expect(start.json.data.entries.filter((e: any) => e.folder).map((e: any) => e.name)).toEqual(expect.arrayContaining(['backend', 'frontend', 'shared']));
    expect((await browse('~')).json.data.dir).toBe('~');
    expect((await browse('/')).json.data.parent).toBeNull();
    expect((await browse(join(dir, 'no-such'))).status).toBe(404);
    expect((await browse('relative/path')).status).toBe(400);
    writeFileSync(join(dir, 'afile.yaml'), 'a: 1\n');
    expect((await browse(join(dir, 'afile.yaml'))).status).toBe(400);
    expect((await call('GET', '/api/config/browse', { auth: false })).status).toBe(401);
  });
});

describe('the menu of workloads', () => {
  const ids = async (from = call): Promise<string[]> => (await from('GET', '/api/workloads')).json.data.workloads.map((w: any) => w.id);
  const remove = (path: string): Promise<Res> => call('POST', '/api/workloads/remove', { body: { file: path } });
  const state = (name: string): any => JSON.parse(readFileSync(join(dir, 'state', name), 'utf8'));
  const teams = join(dir, 'teams');

  it('takes a workload off the list, keeps its file, and refuses one that runs', async () => {
    const shell = join(teams, 'new-shell', 'workload.yaml');
    expect(await ids()).toContain('new-shell');
    const gone = await remove(shell);
    expect(gone.status).toBe(200);
    expect(gone.json.data.workloads.map((w: any) => w.id)).not.toContain('new-shell');
    expect(existsSync(shell)).toBe(true);
    expect(state('known.json')).not.toContain(shell);
    expect(state('menu.json').hidden).toContain(shell);

    expect((await remove(shell)).status).toBe(404); // not listed any more
    expect((await remove('/etc/passwd')).status).toBe(404);
    expect((await call('POST', '/api/workloads/remove', { body: null })).status).toBe(404);

    wrk(['up', file, 'sh']);
    await until(async () => (await roleOf('sh')).runtime === 'up');
    const busy = await remove(file);
    expect(busy.status).toBe(409);
    expect(busy.json.error).toMatch(/stop the whole workload first/);
    expect(await ids()).toContain('demo');
  });

  it('keeps a removed file off the list even when a settings file names it, until it is added again', async () => {
    const team = join(teams, 'new-team', 'workload.yaml');
    const local = (await call('GET', '/api/config/doc?layer=local&id=config.yaml')).json.data;
    const text = `${local.text}workloads:\n  - "${team}"\n`;
    expect((await call('PUT', '/api/config/doc', { body: { layer: 'local', id: 'config.yaml', text, sha: local.sha } })).status).toBe(200);
    expect((await remove(team)).status).toBe(200);
    expect(await ids()).not.toContain('new-team');

    expect((await call('POST', '/api/config/workload', { body: { mode: 'add', file: team } })).status).toBe(200);
    expect(await ids()).toContain('new-team');
    expect(state('menu.json').hidden).not.toContain(team);
  });

  it('remembers the workload that is open, and a workspace per workload', async () => {
    expect((await call('PUT', '/api/menu', { body: { open: 'new-solo' } })).status).toBe(200);
    expect((await call('GET', '/api/menu')).json.data).toEqual({ open: 'new-solo' });
    expect((await call('PUT', '/api/menu', { body: { open: '../x' } })).status).toBe(400);
    expect((await call('PUT', '/api/menu', { body: { open: 7 } })).status).toBe(400);
    expect(state('menu.json').open).toBe('new-solo');
    expect((await call('PUT', '/api/layouts/ws.new-solo', { body: { panels: { a: 1 } } })).status).toBe(200);
    expect((await call('GET', '/api/layouts/ws.new-solo')).json.data).toEqual({ panels: { a: 1 } });
  });

  it('shows the same list and the same open workload after the service starts again', async () => {
    const { createCockpit } = await import('../backend/src/server.js');
    const again = await createCockpit({ port: 0, token: TOKEN, workloads: [file], pollMs: 300, staticDir: join(dir, 'no-frontend'), helpDir: join(dir, 'help') });
    const was = port;
    try {
      const before = await ids();
      port = again.port;
      expect(await ids()).toEqual(before);
      expect(before).not.toContain('new-shell');
      expect((await call('GET', '/api/menu')).json.data).toEqual({ open: 'new-solo' });
    } finally {
      port = was;
      await again.close();
    }
  });
});

describe('refreshing a workload', () => {
  const demo = async (res?: Res): Promise<any> => (res ?? await call('GET', '/api/workloads')).json.data.workloads.find((w: any) => w.id === 'demo');

  it('reads the workload file again whatever its timestamp, and tells the open panels to reload', async () => {
    const text = readFileSync(file, 'utf8');
    const stamp = new Date(Math.floor(statSync(file).mtimeMs / 1000) * 1000); // whole seconds: utimes keeps no more on every file system
    const events = socketTo('/ws/events');
    const changed: string[] = [];
    events.on('message', (data) => { const e = JSON.parse(String(data)); if (e.t === 'changed' && e.workload === 'demo') changed.push(e.what); });
    await new Promise((r) => events.on('open', r));
    try {
      utimesSync(file, stamp, stamp);
      await call('POST', '/api/workloads/demo/refresh', { body: {} });
      changed.length = 0;
      // A change that keeps the file's timestamp (a restore, a copy with -p) is not seen by the poll.
      writeFileSync(file, `${text.trimEnd()}\n  - id: refreshed\n    kind: shell\n`);
      utimesSync(file, stamp, stamp);
      await sleep(700);
      expect((await demo()).roles.map((r: any) => r.id)).not.toContain('refreshed');

      const done = await call('POST', '/api/workloads/demo/refresh', { body: {} });
      expect(done.status).toBe(200);
      const view = await demo(done);
      expect(view.roles.map((r: any) => r.id)).toContain('refreshed');
      await until(() => changed.includes('config') && changed.includes('board'));
      for (const s of view.state) expect(changed).toContain(s.key);
    } finally {
      events.close();
      writeFileSync(file, text);
      await call('POST', '/api/workloads/demo/refresh', { body: {} });
    }
    expect((await demo()).roles.map((r: any) => r.id)).not.toContain('refreshed');
  });

  it('answers 404 for a workload that is not loaded', async () => {
    expect((await call('POST', '/api/workloads/nope/refresh', { body: {} })).status).toBe(404);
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
