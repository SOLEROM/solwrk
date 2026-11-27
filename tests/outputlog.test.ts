import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isolate, killServer, makeProject, sleep, TEAM, tmuxRaw, until, wrk } from './helpers.js';

const { dir, socket } = isolate('outlog');
const plain = makeProject(dir); // workload `demo`: no output_log
const LOGGED = (on: boolean): string => `name: logged
name_prefix: "l-"
${on ? 'output_log: true\n' : ''}output_log_max_kb: 64
state: { findings: ops/findings, reports: ops/reports }
roles:
  - { id: sh, kind: shell, command: "echo hello-from-sh; exec sh" }
  - { id: noisy, kind: shell, command: "exec sh" }
  - { id: ask, prompt: "builtin:ask" }
`;
const logged = join(dir, 'logged', 'workload.yaml');
mkdirSync(dirname(logged));
writeFileSync(logged, LOGGED(true));

const {
  OUTPUT_LOG, fileCap, lineStart, outputLogFile, outputLogRoot, outputLogScript, outputLogSize, pipeCommand, prepareOutputLog, readOutputLog,
  readWant, removeOutputLog, rotatedFile, sizeText, startMarker,
} = await import('../shared/src/outputlog.js');
const { parseWorkload } = await import('../shared/src/spec.js');

const piped = (session: string): string => tmuxRaw(socket, ['display-message', '-p', '-t', `=${session}:`, '#{pane_pipe}']).trim();
const type = (session: string, text: string): string => tmuxRaw(socket, ['send-keys', '-t', `=${session}:`, text, 'Enter']);
const logText = (role: string): string => readOutputLog('logged', role, OUTPUT_LOG.readMax)?.bytes.toString('utf8') ?? '';
const mode = (path: string): number => statSync(path).mode & 0o777;

beforeAll(() => killServer(socket));
afterAll(() => killServer(socket));

describe('the output_log option of a workload file', () => {
  const parse = (extra: string) => parseWorkload(`name: x\n${extra}roles: [{id: a, kind: shell}]\n`, '/p/workload.yaml');

  it('is off unless the file turns it on, and carries the size limit', () => {
    expect(parseWorkload(TEAM, '/p/workload.yaml').outputLog).toBeNull();
    expect(parse('output_log: false\n').outputLog).toBeNull();
    expect(parse('output_log_max_kb: 128\n').outputLog).toBeNull(); // a limit alone turns nothing on
    expect(parse('output_log: true\n').outputLog).toEqual({ maxKb: OUTPUT_LOG.defKb });
    expect(parse('output_log: true\noutput_log_max_kb: 128\n').outputLog).toEqual({ maxKb: 128 });
  });

  it('refuses a value that is not a switch, and a limit outside the bounds', () => {
    expect(() => parse('output_log: yes please\n')).toThrow(/:2: output_log must be true or false/);
    expect(() => parse('output_log: true\noutput_log_max_kb: 8\n')).toThrow(/:3: output_log_max_kb must be a whole number from 64 to 1048576/);
    expect(() => parse('output_log_max_kb: 99999999\n')).toThrow(/output_log_max_kb must be a whole number/);
    expect(() => parse('output_log_max_kb: 100.5\n')).toThrow(/output_log_max_kb must be a whole number/);
    expect(() => parse('output_log_max_kb: "128"\n')).toThrow(/output_log_max_kb must be a whole number/);
  });
});

describe('names and commands of the log', () => {
  it('puts a log under the state folder, named by ids only', () => {
    expect(outputLogFile('demo', 'wrk-alpha')).toBe(join(process.env.SOLWRK_STATE_DIR!, 'logs', 'demo', 'wrk-alpha.log'));
    expect(rotatedFile(outputLogFile('demo', 'mgr'))).toMatch(/logs\/demo\/mgr\.log\.1$/);
    for (const bad of ['..', '../x', 'a/b', '', 'a b', '.hidden', 'x'.repeat(41)]) {
      expect(() => outputLogFile(bad, 'mgr')).toThrow(/workload id and a role id/);
      expect(() => outputLogFile('demo', bad)).toThrow(/workload id and a role id/);
    }
  });

  it('quotes every word of the pipe command for the shell and for tmux', () => {
    expect(pipeCommand('/s/logs/demo/mgr.log', 64, '/r/runner/output-log.sh')).toBe("exec /bin/sh '/r/runner/output-log.sh' '/s/logs/demo/mgr.log' 65536");
    const odd = pipeCommand("/s t/it's #{pane_id} #(reboot) $(x) `y`/mgr.log", 64, '/r #1/o.sh');
    expect(odd).toBe("exec /bin/sh '/r ##1/o.sh' '/s t/it'\\''s ##{pane_id} ##(reboot) $(x) `y`/mgr.log' 65536");
    // What /bin/sh makes of it, after tmux has turned each ## back into #: the same words, nothing run.
    const words = execFileSync('/bin/sh', ['-c', `set -- ${odd.replace(/##/g, '#').replace(/^exec \/bin\/sh /, '')}; printf '%s\\n' "$@"`], { encoding: 'utf8' });
    expect(words.split('\n').slice(0, 3)).toEqual(['/r #1/o.sh', "/s t/it's #{pane_id} #(reboot) $(x) `y`/mgr.log", '65536']);
    expect(() => pipeCommand('/f', 1.5)).toThrow();
    expect(() => pipeCommand('/f', 0)).toThrow();
  });

  it('marks a start with a line that leaves a full-screen program behind', () => {
    const mark = startMarker('wrk-alpha', new Date('2026-11-26T10:00:00Z'));
    expect(mark).toContain('--- solWrk: wrk-alpha started 2026-11-26T10:00:00.000Z ---\r\n');
    expect(mark.startsWith('\x1b[?1047l')).toBe(true); // not ?1049l: that also moves the cursor to where it was saved
    expect(Buffer.byteLength(startMarker('x'.repeat(40)))).toBeLessThan(OUTPUT_LOG.slack);
  });

  it('reads the wanted bytes of a request inside fixed limits', () => {
    expect(readWant(undefined)).toBe(OUTPUT_LOG.readDef);
    expect(readWant('')).toBe(OUTPUT_LOG.readDef);
    expect(readWant('100')).toBe(100);
    expect(readWant(String(1 << 30))).toBe(OUTPUT_LOG.readMax);
    for (const bad of ['0', '-1', 'abc', '1e3', '1.5', ['1', '2'], {}]) expect(() => readWant(bad)).toThrow(/whole number/);
  });

  it('starts a cut view after the next line break', () => {
    expect(lineStart(Buffer.from('tail of a line\r\nnext'))).toBe(16);
    expect(lineStart(Buffer.from('no break here'))).toBe(0);
    expect(lineStart(Buffer.from('x'.repeat(50) + '\n'), 10)).toBe(0); // too far: keep everything
    expect(fileCap(64)).toBe(32768 - OUTPUT_LOG.slack);
    expect(sizeText(812)).toBe('812 B');
    expect(sizeText(3482)).toBe('3.4 kB');
    expect(sizeText(5 << 20)).toBe('5.0 MB');
    expect(sizeText((1 << 20) - 60)).toBe('1023.9 kB');
    expect(sizeText((1 << 20) - 7)).toBe('1.0 MB'); // not `1024.0 kB`
  });
});

describe('the writer script', () => {
  const run = (file: string, max: number, input: Buffer): void => {
    execFileSync('/bin/sh', [outputLogScript(), file, String(max)], { input });
  };

  it('keeps the newest output inside the limit: one file, then one rotated predecessor', () => {
    const file = join(dir, 'w', 'a.log');
    mkdirSync(dirname(file));
    const lines = Array.from({ length: 6000 }, (_, i) => `line ${i} ${'x'.repeat(40)}\n`).join('');
    run(file, 65536, Buffer.from(lines.slice(0, 1000)));
    expect(readFileSync(file, 'utf8')).toBe(lines.slice(0, 1000)); // under the limit: everything, in one file
    expect(existsSync(`${file}.1`)).toBe(false);
    run(file, 65536, Buffer.from(lines.slice(1000)));
    const now = readFileSync(file, 'utf8');
    const old = readFileSync(`${file}.1`, 'utf8');
    expect(now.length + old.length).toBeLessThanOrEqual(65536);
    expect(old.length).toBe(fileCap(64));
    expect(lines.endsWith(old + now)).toBe(true); // the newest bytes, whole and in order
    expect(mode(file)).toBe(0o600);
    expect(mode(`${file}.1`)).toBe(0o600);
  });

  it('does nothing without a file or with a limit that is not a number', () => {
    const file = join(dir, 'w', 'b.log');
    run(file, NaN, Buffer.from('x'));
    expect(existsSync(file)).toBe(false);
  });
});

describe('reading and deleting a log on disk', () => {
  it('prepares an owner-only file that ends in a start line, and appends on the next start', () => {
    const file = prepareOutputLog('unit', 'r1', new Date(0));
    expect(file).toBe(outputLogFile('unit', 'r1'));
    expect(mode(file)).toBe(0o600);
    expect(mode(dirname(file))).toBe(0o700);
    expect(mode(outputLogRoot())).toBe(0o700);
    writeFileSync(file, 'first run\r\n', { flag: 'a' });
    prepareOutputLog('unit', 'r1', new Date(1000));
    const text = readFileSync(file, 'utf8');
    expect(text.match(/--- solWrk: r1 started/g)).toHaveLength(2);
    expect(text.indexOf('first run')).toBeLessThan(text.lastIndexOf('--- solWrk'));
  });

  it('sends the newest bytes over both files, and says when older ones were left out', () => {
    const file = outputLogFile('unit', 'r2');
    writeFileSync(`${file}.1`, 'old-1\nold-2\nold-3\n', { mode: 0o600 });
    writeFileSync(file, 'new-1\nnew-2\n', { mode: 0o600 });
    expect(readOutputLog('unit', 'r2')).toMatchObject({ size: 30, truncated: false });
    expect(readOutputLog('unit', 'r2')!.bytes.toString()).toBe('old-1\nold-2\nold-3\nnew-1\nnew-2\n');
    const part = readOutputLog('unit', 'r2', 20)!;
    expect(part.truncated).toBe(true);
    expect(part.bytes.toString()).toBe('old-3\nnew-1\nnew-2\n'); // 20 bytes cut "ld-2\n" in two: the view starts at the next line
    expect(readOutputLog('unit', 'r2', 5)!.bytes.toString()).toBe('ew-2\n'); // no break before the end: nothing is dropped
    expect(outputLogSize('unit', 'r2')).toBe(30);
    expect(readOutputLog('unit', 'nobody')).toBeNull();
    expect(outputLogSize('unit', 'nobody')).toBeNull();
  });

  it('does not read through a link put in the place of a log', () => {
    const secret = join(dir, 'secret.txt');
    writeFileSync(secret, 'not a log');
    symlinkSync(secret, outputLogFile('unit', 'linked'));
    expect(readOutputLog('unit', 'linked')).toBeNull();
    expect(outputLogSize('unit', 'linked')).toBeNull();
    prepareOutputLog('unit', 'linked'); // a start replaces the link, it does not write through it
    expect(readFileSync(secret, 'utf8')).toBe('not a log');
    expect(readOutputLog('unit', 'linked')!.bytes.toString()).toContain('linked started');
  });

  it('removes both files, or empties the one that is still being written', () => {
    const file = outputLogFile('unit', 'r2');
    expect(removeOutputLog('unit', 'r2', true)).toBe(30);
    expect(existsSync(`${file}.1`)).toBe(false);
    expect(statSync(file).size).toBe(0);
    expect(removeOutputLog('unit', 'r2', false)).toBe(0);
    expect(existsSync(file)).toBe(false);
    expect(removeOutputLog('unit', 'r2', false)).toBeNull();
  });
});

describe('wrk with real tmux', () => {
  it('pipes nothing and writes no file for a workload without the option', async () => {
    expect(wrk(['up', plain, 'sh', 'ask']).code).toBe(0);
    expect(piped('demo__sh')).toBe('0');
    expect(piped('demo__ask')).toBe('0');
    type('demo__sh', 'echo not-logged');
    await until(() => tmuxRaw(socket, ['capture-pane', '-p', '-t', '=demo__sh:']).includes('not-logged'));
    wrk(['restart', plain, 'sh']);
    expect(piped('demo__sh')).toBe('0');
    expect(existsSync(outputLogRoot() + '/demo')).toBe(false);
    expect(wrk(['status', plain]).out).not.toContain('output logged');
    expect(wrk(['logs', plain]).out).toMatch(/output log off[\s\S]*sh\s+no log/);
    expect(wrk(['check', plain]).out).not.toContain('output log');
  });

  it('writes what each role prints to its log, from the first line on', async () => {
    const res = wrk(['up', logged]);
    expect(res.code).toBe(0);
    expect(res.out).toMatch(/output log: ON\. Everything these roles print is kept in .*\/logs\/logged/);
    for (const role of ['sh', 'noisy', 'ask']) expect(piped(`logged__${role}`)).toBe('1');
    await until(() => logText('sh').includes('hello-from-sh') && logText('ask').includes('FAKE-CLAUDE'));
    expect(logText('sh')).toMatch(/^\x1b\[\?1047l.*\r\n--- solWrk: sh started \d{4}-.*---\r\n[\s\S]*hello-from-sh/);
    expect(logText('ask')).toContain('name=l-ask');
    type('logged__sh', 'echo "typed-$((6 * 7))"');
    await until(() => logText('sh').includes('typed-42'));
    const file = outputLogFile('logged', 'sh');
    expect(mode(file)).toBe(0o600);
    expect(mode(dirname(file))).toBe(0o700);
    expect(file.startsWith(process.env.SOLWRK_STATE_DIR!)).toBe(true); // in the state folder, not in the workload's
    expect(existsSync(join(dirname(logged), 'logs'))).toBe(false);
    expect(wrk(['status', logged]).out).toMatch(/^  sh\s+up\s+shell.*\[output logged\]$/m);
    expect(wrk(['logs', logged, 'sh']).out).toMatch(/output log on, at most 64\.0 kB per role\n  sh\s+[\d.]+ k?B\s+\S+\/logs\/logged\/sh\.log {2}\(being written\)/);
    expect(wrk(['check', logged]).out).toContain('output log on (at most 64 kB per role)');
  });

  it('holds the size limit for a role that prints a lot, and keeps the newest output', async () => {
    type('logged__noisy', 'i=0; while [ $i -lt 5000 ]; do echo "noise $i xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"; i=$((i+1)); done; echo "END-$((40 + 2))"');
    await until(() => logText('noisy').includes('END-42'));
    const file = outputLogFile('logged', 'noisy');
    expect(existsSync(rotatedFile(file))).toBe(true); // 5000 lines are some 350 kB: it rotated more than once
    expect(statSync(file).size + statSync(rotatedFile(file)).size).toBeLessThanOrEqual(64 * 1024);
    expect(outputLogSize('logged', 'noisy')!).toBeGreaterThan(fileCap(64));
    expect(logText('noisy')).toContain('noise 4999 ');
    expect(logText('noisy')).not.toContain('noise 100 '); // the oldest lines are gone
    expect(mode(rotatedFile(file))).toBe(0o600);
  });

  it('goes on in the same file after a restart, below a new start line', async () => {
    expect(wrk(['restart', logged, 'sh']).out).toMatch(/sh\s+restarted/);
    expect(piped('logged__sh')).toBe('1');
    await until(() => (logText('sh').match(/hello-from-sh/g) ?? []).length >= 2);
    const text = logText('sh');
    expect(text.match(/--- solWrk: sh started/g)).toHaveLength(2);
    expect(text.indexOf('typed-42')).toBeLessThan(text.lastIndexOf('--- solWrk: sh started'));
    type('logged__sh', 'echo "again-$((1 + 1))"');
    await until(() => logText('sh').includes('again-2'));
  });
});

describe('the cockpit', () => {
  const TOKEN = 'L'.repeat(43);
  let cockpit: Awaited<ReturnType<typeof import('../backend/src/server.js')['createCockpit']>>;
  let port = 0;

  function call(method: string, path: string, opts: { auth?: boolean; origin?: boolean } = {}): Promise<{ status: number; json: any }> {
    return new Promise((done, reject) => {
      const headers: Record<string, string> = { Host: `127.0.0.1:${port}` };
      if (opts.auth !== false) headers.Authorization = `Bearer ${TOKEN}`;
      if (method !== 'GET' && opts.origin !== false) headers.Origin = `http://127.0.0.1:${port}`;
      const req = http.request({ host: '127.0.0.1', port, method, path, headers }, (res) => {
        let body = '';
        res.on('data', (c) => (body += c));
        res.on('end', () => {
          let json: unknown = null;
          try { json = JSON.parse(body); } catch { /* not json */ }
          done({ status: res.statusCode ?? 0, json });
        });
      });
      req.on('error', reject);
      req.end();
    });
  }
  const view = async (id: string): Promise<any> => (await call('GET', '/api/workloads')).json.data.workloads.find((w: any) => w.id === id);
  const roleOf = async (id: string, role: string): Promise<any> => (await view(id)).roles.find((r: any) => r.id === role);
  const text = (res: { json: any }): string => Buffer.from(res.json.data.data, 'base64').toString('utf8');

  beforeAll(async () => {
    const { createCockpit } = await import('../backend/src/server.js');
    cockpit = await createCockpit({ port: 0, token: TOKEN, workloads: [plain, logged], pollMs: 300, staticDir: join(dir, 'no-frontend'), helpDir: join(dir, 'help') });
    port = cockpit.port;
  });
  afterAll(async () => { await cockpit?.close(); });

  it('shows which workload asks for a log and which roles are logged now', async () => {
    expect((await view('logged')).outputLog).toEqual({ maxKb: 64 });
    expect((await view('demo')).outputLog).toBeNull();
    expect(await roleOf('logged', 'sh')).toMatchObject({ runtime: 'up', logging: true, hasLog: true });
    expect(await roleOf('demo', 'sh')).toMatchObject({ runtime: 'up', logging: false, hasLog: false });
  });

  it('sends the newest part of a log, as bytes, and never more than asked for', async () => {
    const all = await call('GET', '/api/workloads/logged/log/sh');
    expect(all.status).toBe(200);
    expect(all.json.data).toMatchObject({ role: 'sh', exists: true, truncated: false });
    expect(text(all)).toContain('again-2');
    expect(all.json.data.shown).toBe(all.json.data.size);
    const part = await call('GET', '/api/workloads/logged/log/noisy?bytes=2000');
    expect(part.json.data).toMatchObject({ exists: true, truncated: true });
    expect(part.json.data.shown).toBeLessThanOrEqual(2000);
    expect(part.json.data.size).toBeGreaterThan(2000);
    expect(text(part)).toContain('END-42'); // the end of the log, not its start
    expect(text(part)).toMatch(/^noise \d+ x/); // and it starts at a line
    const none = await call('GET', '/api/workloads/demo/log/sh');
    expect(none.json.data).toEqual({ role: 'sh', exists: false, size: 0, shown: 0, truncated: false, mtime: null, data: '' });
  });

  it('is behind the token, and takes nothing but ids for a path', async () => {
    expect((await call('GET', '/api/workloads/logged/log/sh', { auth: false })).status).toBe(401);
    expect((await call('POST', '/api/workloads/logged/log/sh/remove', { auth: false })).status).toBe(401);
    expect((await call('POST', '/api/workloads/logged/log/sh/remove', { origin: false })).status).toBe(403);
    expect((await call('GET', '/api/workloads/nobody/log/sh')).status).toBe(404);
    writeFileSync(join(outputLogRoot(), 'outside.log'), 'outside');
    for (const bad of ['..%2Foutside', '%2E%2E%2Foutside', '..%2F..%2Fx', 'sh.log', 'a%20b', '.', 'sh%00']) {
      const res = await call('GET', `/api/workloads/logged/log/${bad}`);
      expect([400, 404]).toContain(res.status);
      expect(res.json?.data ?? null).toBeNull();
      expect([400, 404]).toContain((await call('POST', `/api/workloads/logged/log/${bad}/remove`)).status);
    }
    expect((await call('GET', '/api/workloads/..%2Flogged/log/sh')).status).toBe(404);
    for (const bad of ['abc', '0', '-5', '1.5']) expect((await call('GET', `/api/workloads/logged/log/sh?bytes=${bad}`)).status).toBe(400);
    expect(readFileSync(join(outputLogRoot(), 'outside.log'), 'utf8')).toBe('outside');
    expect(await roleOf('logged', 'sh')).toMatchObject({ hasLog: true }); // no remove above did anything
  });

  it('empties the log of a role that is being logged, and the log goes on', async () => {
    const res = await call('POST', '/api/workloads/logged/log/noisy/remove');
    expect(res.json.data).toMatchObject({ role: 'noisy', emptied: true });
    expect(res.json.data.freed).toBeGreaterThan(fileCap(64));
    const file = outputLogFile('logged', 'noisy');
    expect(existsSync(rotatedFile(file))).toBe(false);
    expect(logText('noisy')).not.toContain('END-42');
    type('logged__noisy', 'echo "after-$((2 + 3))"');
    await until(() => logText('noisy').includes('after-5'));
    expect(piped('logged__noisy')).toBe('1');
  });

  it('stops logging a role that is restarted after the option was taken out', async () => {
    writeFileSync(logged, LOGGED(false));
    expect(piped('logged__ask')).toBe('1'); // nothing changes for a role that runs
    expect(wrk(['restart', logged, 'ask']).out).toMatch(/ask\s+restarted/);
    expect(piped('logged__ask')).toBe('0');
    await until(async () => (await roleOf('logged', 'ask')).logging === false && (await view('logged')).outputLog === null);
    expect(await roleOf('logged', 'ask')).toMatchObject({ hasLog: true }); // what was written stays
    expect(logText('ask').match(/--- solWrk: ask started/g)).toHaveLength(1); // and no new start line
    expect(await roleOf('logged', 'sh')).toMatchObject({ logging: true }); // still logged: it was not restarted
    writeFileSync(logged, LOGGED(true));
  });

  it('keeps the log readable after wrk down, until it is deleted', async () => {
    expect(wrk(['down', logged]).code).toBe(0);
    await until(async () => (await roleOf('logged', 'sh')).runtime === 'missing');
    expect(await roleOf('logged', 'sh')).toMatchObject({ logging: false, hasLog: true });
    const res = await call('GET', '/api/workloads/logged/log/sh');
    expect(text(res)).toContain('typed-42');
    expect(text(res)).toContain('again-2');
    expect(wrk(['logs', logged]).out).toMatch(/sh\s+[\d.]+ k?B\s+\S+sh\.log\n/);

    const gone = await call('POST', '/api/workloads/logged/log/sh/remove');
    expect(gone.json.data).toMatchObject({ role: 'sh', emptied: false });
    expect(existsSync(outputLogFile('logged', 'sh'))).toBe(false);
    expect((await call('GET', '/api/workloads/logged/log/sh')).json.data.exists).toBe(false);
    expect((await call('POST', '/api/workloads/logged/log/sh/remove')).status).toBe(404);
    expect(await roleOf('logged', 'sh')).toMatchObject({ hasLog: false });

    expect(wrk(['logs', logged, '--delete', 'noisy']).out).toMatch(/noisy\s+log deleted/);
    expect(existsSync(outputLogFile('logged', 'noisy'))).toBe(false);
    expect(existsSync(outputLogFile('logged', 'ask'))).toBe(true);
    const rest = wrk(['logs', logged, '--delete']);
    expect(rest.out).toMatch(/sh\s+no log/);
    expect(rest.out).toMatch(/ask\s+log deleted/);
    expect(outputLogSize('logged', 'ask')).toBeNull();
    expect(wrk(['logs', logged, '--purge']).code).toBe(2);
    expect(wrk(['logs', logged, 'nobody']).code).toBe(2);
    await sleep(50);
  });
});
