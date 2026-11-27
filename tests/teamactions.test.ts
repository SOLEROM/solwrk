// Workload-level actions of the cockpit, against a real tmux server: a front more or less on
// a worker role, and the whole team started, restarted or stopped at once.
import { readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { transitions } from '../shared/src/notify.js';
import type { Snapshot, TeamProgress } from '../shared/src/protocol.js';
import { isolate, killServer, makeProject, sleep, tmuxRaw, until, wrk } from './helpers.js';

const TEAM = `# the demo team
name: demo
root: .
board:
  file: ops/board/queue.jsonl
state:
  findings: ops/findings
  reports: ops/reports
roles:
  - { id: mgr, prompt: "builtin:mgr", boot: "builtin:mgr", pin: true }   # the manager
  - id: wrk                        # one worker per front
    prompt: "builtin:worker"
    fronts: [alpha, beta]          # the fronts
    default_up: [alpha]
  - { id: sh, kind: shell, command: "exec sh" }
  - { id: quick, kind: shell, command: "echo bye; exit 3", default_up: false }
  - { id: lone, kind: shell, command: "exec sh", fronts: [only], default_up: [] }
`;
// A second team whose worker is named like a front the first one will get: its start is then refused.
const OTHER = `name: other
root: .
board:
  file: ops/board/queue.jsonl
state:
  findings: ops/findings
  reports: ops/reports
roles:
  - { id: wrk, prompt: "builtin:worker", fronts: [taken] }
`;

const { dir, socket } = isolate('team');
const file = makeProject(dir, TEAM);
const otherFile = makeProject(join(dir, 'other'), OTHER);
const TOKEN = 'T'.repeat(43);

type Cockpit = Awaited<ReturnType<typeof import('../backend/src/server.js')['createCockpit']>>;
let cockpit: Cockpit;
let port = 0;
let events: WebSocket;
const progress: TeamProgress[] = [];
const snapshots: Snapshot[] = [];

interface Res { status: number; json: any }
function call(method: string, path: string, opts: { headers?: Record<string, string>; body?: unknown; auth?: boolean } = {}): Promise<Res> {
  return new Promise((resolvePromise, reject) => {
    const payload = opts.body === undefined ? undefined : JSON.stringify(opts.body);
    const headers: Record<string, string> = { Host: `127.0.0.1:${port}` };
    if (opts.auth !== false) headers.Authorization = `Bearer ${TOKEN}`;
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
        resolvePromise({ status: res.statusCode ?? 0, json });
      });
    });
    req.on('error', reject);
    req.end(payload);
  });
}
const team = (verb: unknown, id = 'demo'): Promise<Res> => call('POST', `/api/workloads/${id}/team`, { body: { verb } });
const addFront = (body: unknown, id = 'demo'): Promise<Res> => call('POST', `/api/workloads/${id}/fronts`, { body });
const removeFront = (body: unknown, id = 'demo'): Promise<Res> => call('POST', `/api/workloads/${id}/fronts/remove`, { body });
const text = (): string => readFileSync(file, 'utf8');
const sessions = (): string[] => tmuxRaw(socket, ['list-sessions', '-F', '#{session_name}']).trim().split('\n').filter(Boolean).sort();
const pid = (role: string): string => tmuxRaw(socket, ['display-message', '-p', '-t', `=demo__${role}:`, '#{pane_pid}']).trim();
const roles = async (): Promise<Record<string, string>> => {
  const demo = (await call('GET', '/api/workloads')).json.data.workloads.find((w: any) => w.id === 'demo');
  return Object.fromEntries(demo.roles.map((r: any) => [r.id, r.runtime]));
};
/** Every "exited" notice a browser in the background would have got from the snapshots since `from`. */
const exitNotices = (from: number): string[] =>
  snapshots.slice(from).flatMap((after, i) => (i === 0 ? [] : transitions(snapshots[from + i - 1], after))).filter((n) => n.kind === 'exited').map((n) => n.role);

beforeAll(async () => {
  killServer(socket);
  const { createCockpit } = await import('../backend/src/server.js');
  cockpit = await createCockpit({ port: 0, token: TOKEN, workloads: [file, otherFile], pollMs: 200, staticDir: join(dir, 'no-frontend'), helpDir: join(dir, 'help') });
  port = cockpit.port;
  events = new WebSocket(`ws://127.0.0.1:${port}/ws/events`, ['solwrk', `solwrk.auth.${TOKEN}`], { headers: { Origin: `http://127.0.0.1:${port}` } });
  events.on('message', (data) => {
    const event = JSON.parse(String(data));
    if (event.t === 'team') progress.push(event);
    if (event.t === 'snapshot') snapshots.push(event.data);
  });
  await new Promise((r) => events.on('open', r));
});
afterAll(async () => {
  events?.terminate();
  await cockpit?.close();
  killServer(socket);
});

describe('the gate before the workload-level actions', () => {
  it('needs the token and this cockpit as Origin, and does nothing without them', async () => {
    const calls: [string, unknown][] = [
      ['/api/workloads/demo/team', { verb: 'up' }],
      ['/api/workloads/demo/fronts', { role: 'wrk', front: 'gamma' }],
      ['/api/workloads/demo/fronts/remove', { role: 'wrk', front: 'beta' }],
    ];
    for (const [path, body] of calls) {
      expect((await call('POST', path, { body, auth: false })).status).toBe(401);
      expect((await call('POST', path, { body, headers: { Authorization: 'Bearer guess' } })).status).toBe(401);
      expect((await call('POST', path, { body, headers: { Origin: 'http://evil.example' } })).status).toBe(403);
      expect((await call('POST', path, { body, headers: { Origin: '' } })).status).toBe(403);
      expect((await call('POST', path, { body, headers: { Host: 'evil.example' } })).status).toBe(403);
      expect((await call('GET', path)).status).toBe(404);
    }
    expect(sessions()).toEqual([]);
    expect(text()).toBe(TEAM);
  });

  it('checks the workload, the verb, the role and the name on the server', async () => {
    expect((await team('up', 'nobody')).status).toBe(404);
    for (const verb of ['bogus', '', 'UP', null, 7, ['up'], 'kill-server']) expect((await team(verb)).status).toBe(400);
    expect((await call('POST', '/api/workloads/demo/team', {})).status).toBe(400);

    expect((await addFront({ role: 'wrk', front: 'gamma' }, 'nobody')).status).toBe(404);
    const refused: [unknown, RegExp][] = [
      [{ role: 'mgr', front: 'gamma' }, /role with fronts/],          // a role without fronts
      [{ role: 'wrk-alpha', front: 'gamma' }, /role with fronts/],    // the expanded id, not the role of the file
      [{ role: 'nobody', front: 'gamma' }, /role with fronts/],
      [{ role: ['wrk'], front: 'gamma' }, /role with fronts/],
      [{ front: 'gamma' }, /role with fronts/],
      [{ role: 'wrk' }, /front must be a string/],
      [{ role: 'wrk', front: 7 }, /front must be a string/],
      [{ role: 'wrk', front: 'gamma', defaultUp: 'yes' }, /defaultUp/],
      [{ role: 'wrk', front: '' }, /needs a name/],
      [{ role: 'wrk', front: 'two words' }, /letters, digits/],
      [{ role: 'wrk', front: '../x' }, /letters, digits/],
      [{ role: 'wrk', front: 'a;tmux kill-server' }, /letters, digits/],
      [{ role: 'wrk', front: 'x'.repeat(25) }, /letters, digits/],
      [{ role: 'wrk', front: 'alpha' }, /already has the front "alpha"/],
      [{ role: 'wrk', front: 'Beta' }, /differs only in capitals/],
      [null, /role with fronts/],
    ];
    for (const [body, why] of refused) {
      const res = await addFront(body);
      expect(res.status).toBe(400);
      expect(res.json.error).toMatch(why);
    }
    expect(text()).toBe(TEAM);
    expect(sessions()).toEqual([]);
  });
});

describe('adding a front from the cockpit', () => {
  it('writes the workload file, keeps the rest of it as it was, and starts the new role', async () => {
    const res = await addFront({ role: 'wrk', front: 'gamma' });
    expect(res.status).toBe(200);
    expect(res.json.data).toMatchObject({ role: 'wrk-gamma', terminalId: 'term:demo/wrk-gamma', started: true });
    expect(text()).toBe(TEAM.replace('fronts: [alpha, beta]   ', 'fronts: [alpha, beta, gamma]   ').replace('default_up: [alpha]', 'default_up: [alpha, gamma]'));
    expect(sessions()).toEqual(['demo__wrk-gamma']); // the new role only: nothing else is started
    const view = res.json.data.snapshot.workloads.find((w: any) => w.id === 'demo').roles.find((r: any) => r.id === 'wrk-gamma');
    expect(view).toMatchObject({ front: 'gamma', runtime: 'up', defaultUp: true, kind: 'claude' });
    await until(() => tmuxRaw(socket, ['capture-pane', '-p', '-t', '=demo__wrk-gamma:']).includes('WRK_FRONT=gamma'));
  });

  it('keeps a front out of the default set when asked, and still starts it', async () => {
    const before = text();
    const res = await addFront({ role: 'wrk', front: 'delta', defaultUp: false });
    expect(res.json.data).toMatchObject({ role: 'wrk-delta', started: true });
    expect(text()).toBe(before.replace('[alpha, beta, gamma]', '[alpha, beta, gamma, delta]'));
    expect((await roles())['wrk-delta']).toBe('up');
    const view = res.json.data.snapshot.workloads.find((w: any) => w.id === 'demo').roles.find((r: any) => r.id === 'wrk-delta');
    expect(view.defaultUp).toBe(false);
  });

  it('says so when the file was written but the role did not start, and leaves a file that loads', async () => {
    expect(wrk(['up', otherFile]).code).toBe(0); // an agent named wrk-taken now runs in another workload
    const before = text();
    const res = await addFront({ role: 'wrk', front: 'taken' });
    expect(res.status).toBe(200);
    expect(res.json.data).toMatchObject({ role: 'wrk-taken', started: false });
    expect(res.json.data.output).toMatch(/^wrk-taken: refused — an agent named "wrk-taken" already runs in workload other/);
    expect(res.json.data.output).not.toContain('\n');
    expect(text()).toBe(before.replace('gamma, delta]', 'gamma, delta, taken]').replace('default_up: [alpha, gamma]', 'default_up: [alpha, gamma, taken]'));
    expect(wrk(['check', file]).code).toBe(0);
    expect((await roles())['wrk-taken']).toBe('missing');
    expect(sessions()).not.toContain('demo__wrk-taken');
  });

  it('writes nothing when the file changed on disk between its read and its write', async () => {
    const { workloadEdit } = await import('../backend/src/configdocs.js');
    const before = text();
    const outside = `${before}# edited in an editor meanwhile\n`;
    const edit = workloadEdit(cockpit.registry, file, (now) => {
      writeFileSync(file, outside);
      return now.replace('the demo team', 'the cockpit was here');
    });
    await expect(edit).rejects.toMatchObject({ status: 409 });
    expect(text()).toBe(outside);
    writeFileSync(file, before);
  });

  it('refuses a result that would not load as a workload, and writes nothing', async () => {
    const { workloadEdit } = await import('../backend/src/configdocs.js');
    const before = text();
    await expect(workloadEdit(cockpit.registry, file, (now) => now.replace('name: demo', 'name: "not an id"'))).rejects.toMatchObject({ status: 422 });
    await expect(workloadEdit(cockpit.registry, '/etc/hostname', (now) => now)).rejects.toMatchObject({ status: 404 });
    expect(text()).toBe(before);
  });
});

describe('the whole team at once', () => {
  it('starts every role that is not running, reports each one, and names the one that failed', async () => {
    const gamma = pid('wrk-gamma');
    const at = progress.length;
    const res = await team('up');
    expect(res.status).toBe(200);
    const done = Object.fromEntries(res.json.data.roles.map((r: any) => [r.role, r.action]));
    expect(done).toEqual({ mgr: 'started', 'wrk-alpha': 'started', 'wrk-beta': 'started', 'wrk-taken': 'refused', sh: 'started', quick: 'started', 'lone-only': 'started' });
    expect(res.json.data).toMatchObject({ workload: 'demo', verb: 'up', code: 1, error: null });
    expect(res.json.data.roles.find((r: any) => r.role === 'wrk-taken')).toMatchObject({ ok: false, detail: expect.stringContaining('workload other') });
    expect(pid('wrk-gamma')).toBe(gamma); // a role that was up is left alone

    // every browser was told role by role, and told that it ended
    const told = progress.slice(at);
    expect(told.filter((e) => !e.end).map((e) => `${e.done}/${e.total} ${e.result?.role}`)).toEqual(
      ['1/7 mgr', '2/7 wrk-alpha', '3/7 wrk-beta', '4/7 wrk-taken', '5/7 sh', '6/7 quick', '7/7 lone-only']);
    expect(told[told.length - 1]).toMatchObject({ t: 'team', workload: 'demo', verb: 'up', end: true, done: 7, total: 7, result: null });

    await until(async () => (await roles()).quick === 'exited');
    expect(await roles()).toMatchObject({ mgr: 'up', 'wrk-alpha': 'up', 'wrk-beta': 'up', 'wrk-gamma': 'up', 'wrk-delta': 'up', sh: 'up', 'lone-only': 'up', 'wrk-taken': 'missing' });
  });

  it('refuses a second action on the same workload while one runs, and lets another workload go on', async () => {
    const before = text();
    const at = progress.length;
    const running = team('restart');
    while (progress.length === at) await sleep(2); // the restart is under way: its first role is done, seven are to come
    const [first, second, front, plain, other] = await Promise.all([
      running, team('down'), addFront({ role: 'wrk', front: 'late' }),
      call('POST', '/api/lifecycle', { body: { verb: 'down', workload: 'demo', roles: [] } }), team('up', 'other'),
    ]);
    expect(first.status).toBe(200);
    for (const res of [second, front, plain]) {
      expect(res.status).toBe(409);
      expect(res.json.error).toMatch(/"Restart all of demo" is still under way/);
    }
    expect(other.status).toBe(200);
    expect(text()).toBe(before);
    expect((await roles()).mgr).toBe('up'); // the refused stop did not run
    // and the workload is free again afterwards, also after an action that failed
    expect((await team('bogus')).status).toBe(400);
    expect((await team('up')).json.data.roles.map((r: any) => r.role).sort()).toEqual(['quick', 'wrk-taken']);
  });

  it('restarts every role that has a session, in place, without an "exited" notice', async () => {
    await until(async () => (await roles()).quick === 'exited');
    const was = { mgr: pid('mgr'), alpha: pid('wrk-alpha'), sh: pid('sh') };
    const from = snapshots.length - 1;
    const res = await team('restart');
    expect(res.json.data.code).toBe(0);
    const done = Object.fromEntries(res.json.data.roles.map((r: any) => [r.role, r.action]));
    expect(done).toMatchObject({ mgr: 'restarted', 'wrk-alpha': 'restarted', sh: 'restarted', quick: 'restarted (had exited)' });
    expect(done['wrk-taken']).toBeUndefined(); // it was not running, and a restart of the team does not start it
    await until(() => pid('mgr') !== '' && pid('mgr') !== was.mgr && pid('wrk-alpha') !== was.alpha && pid('sh') !== was.sh);
    await until(async () => (await roles()).quick === 'exited');
    expect(sessions()).not.toContain('demo__wrk-taken');
    expect(exitNotices(from).filter((role) => role !== 'quick')).toEqual([]); // quick exits by itself, as its command says
  });

  it('stops every role that has a session, without an "exited" notice, and leaves other workloads alone', async () => {
    const from = snapshots.length - 1;
    const res = await team('down');
    expect(res.json.data).toMatchObject({ code: 0, error: null });
    expect(res.json.data.roles.every((r: any) => r.action === 'stopped')).toBe(true);
    expect(res.json.data.roles.map((r: any) => r.role)).not.toContain('wrk-taken');
    expect(sessions()).toEqual(['other__wrk-taken']);
    await until(async () => Object.values(await roles()).every((r) => r === 'missing'));
    expect(exitNotices(from)).toEqual([]);

    const again = await team('down');
    expect(again.json.data).toMatchObject({ code: 0, roles: [], error: null });
    expect((await team('restart')).json.data.roles).toEqual([]);
  });

  it('is the same from the command line: --all, and --json for one line per role', async () => {
    const lines = wrk(['up', file, 'sh', 'mgr']).out;
    expect(lines).toMatch(/sh\s+started/);
    const out = wrk(['restart', file, '--all', '--json']);
    expect(out.code).toBe(0);
    expect(out.out.trim().split('\n').map((l) => JSON.parse(l))).toEqual([
      { total: 2 }, { role: 'mgr', action: 'restarted', ok: true }, { role: 'sh', action: 'restarted', ok: true },
    ]);
    expect(wrk(['restart', file]).code).toBe(2);
    expect(wrk(['restart', file, '--all', 'mgr']).out).toMatch(/--all or role names, not both/);
    const down = wrk(['down', 'demo', '--all']);
    expect(down.out).toMatch(/mgr\s+stopped/);
    expect(down.out).not.toMatch(/wrk-alpha/);
    expect(wrk(['down', 'demo', '--all']).out).toMatch(/nothing to stop/);
    expect(sessions()).toEqual(['other__wrk-taken']);
  });
});

describe('removing a front from the cockpit', () => {
  it('stops the role first, then takes the front out of the file', async () => {
    expect(wrk(['up', file, 'wrk-gamma', 'wrk-alpha']).code).toBe(0);
    const before = text();
    const res = await removeFront({ role: 'wrk', front: 'gamma' });
    expect(res.status).toBe(200);
    expect(res.json.data.role).toBe('wrk-gamma');
    expect(text()).toBe(before.replace('gamma, delta, taken]', 'delta, taken]').replace('[alpha, gamma, taken]', '[alpha, taken]'));
    expect(sessions()).toEqual(['demo__wrk-alpha', 'other__wrk-taken']);
    expect(await roles()).not.toHaveProperty('wrk-gamma');
    expect(res.json.data.snapshot.others).toEqual([]); // no session left behind under "Other terminals"
  });

  it('removes a front that was not running, and refuses the last one and one that is not there', async () => {
    expect((await removeFront({ role: 'wrk', front: 'taken' })).status).toBe(200);
    expect(text()).toContain('fronts: [alpha, beta, delta]');
    expect(text()).toContain('default_up: [alpha]');
    const before = text();
    const last = await removeFront({ role: 'lone', front: 'only' });
    expect(last.status).toBe(400);
    expect(last.json.error).toMatch(/last front/);
    for (const body of [{ role: 'wrk', front: 'gamma' }, { role: 'wrk', front: 7 }, { role: 'mgr', front: 'alpha' }, { role: 'wrk' }, null]) {
      expect((await removeFront(body)).status).toBe(400);
    }
    expect((await removeFront({ role: 'wrk', front: 'alpha' }, 'nobody')).status).toBe(404);
    expect(text()).toBe(before);
    expect(sessions()).toContain('demo__wrk-alpha');
  });
});
