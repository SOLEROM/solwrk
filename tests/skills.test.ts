import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isolate, killServer, REPO, tmuxRaw, until, wrk } from './helpers.js';

const { dir, socket } = isolate('skills');
const skills = join(dir, 'skills');
const teams = join(dir, 'teams');
process.env.SOLWRK_SKILLS_DIR = skills;
const TOKEN = 'S'.repeat(43);

const PROBE = `---
name: Probe
description: "Asks two things. Then writes one file."
dir: workloads
permission_mode: acceptEdits
tools: [Read, "Bash(wrk check *)"]
params:
  - { key: title, label: Title, type: text, default: "" }
  - { key: depth, type: choice, options: [quick, deep], default: quick }
  - { key: rounds, type: number, min: 1, max: 9, default: 3 }
  - { key: strict, type: bool, default: true }
  - { key: where, type: path }
---
# Probe

Ask, then write. A literal {{name}} here is not a template.
`;
function skill(id: string, text: string): void {
  mkdirSync(join(skills, id), { recursive: true });
  writeFileSync(join(skills, id, 'SKILL.md'), text);
}

type Cockpit = Awaited<ReturnType<typeof import('../backend/src/server.js')['createCockpit']>>;
let cockpit: Cockpit;
let port = 0;
function call(method: string, path: string, body?: unknown, auth = true): Promise<{ status: number; json: any }> {
  return new Promise((resolvePromise, reject) => {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const headers: Record<string, string> = { Host: `127.0.0.1:${port}` };
    if (auth) headers.Authorization = `Bearer ${TOKEN}`;
    if (method !== 'GET') headers.Origin = `http://127.0.0.1:${port}`;
    if (payload) Object.assign(headers, { 'Content-Type': 'application/json', 'Content-Length': String(Buffer.byteLength(payload)) });
    const req = http.request({ host: '127.0.0.1', port, method, path, headers }, (res) => {
      let text = '';
      res.on('data', (c) => (text += c));
      res.on('end', () => resolvePromise({ status: res.statusCode ?? 0, json: JSON.parse(text) }));
    });
    req.on('error', reject);
    req.end(payload);
  });
}
const pane = (): string => tmuxRaw(socket, ['capture-pane', '-p', '-J', '-t', '=skill-probe:']);

beforeAll(async () => {
  killServer(socket);
  skill('probe', PROBE);
  skill('broken', '---\ndescription: x\nparams:\n  - { key: Bad Key }\n---\ntext\n');
  mkdirSync(join(skills, 'empty')); // no SKILL.md: not a skill
  mkdirSync(join(dir, 'outside'));
  writeFileSync(join(dir, 'outside', 'SKILL.md'), PROBE);
  symlinkSync(join(dir, 'outside'), join(skills, 'linked'));
  mkdirSync(join(dir, 'config'), { recursive: true });
  writeFileSync(join(dir, 'config', 'config.yaml'), `workloads_dir: "${teams}"\n`);
  const { createCockpit } = await import('../backend/src/server.js');
  cockpit = await createCockpit({ port: 0, token: TOKEN, pollMs: 300, staticDir: join(dir, 'no-frontend'), helpDir: join(dir, 'help') });
  port = cockpit.port;
});
afterAll(async () => {
  await cockpit?.close();
  killServer(socket);
});

describe('the skill file', () => {
  it('is parsed and checked', async () => {
    const { parseSkill, coerceValue, skillValues } = await import('../shared/src/skills.js');
    const s = parseSkill('probe', PROBE);
    expect(s).toMatchObject({ name: 'Probe', dir: 'workloads', permissionMode: 'acceptEdits', tools: ['Read', 'Bash(wrk check *)'], model: null });
    expect(s.params.map((p) => [p.key, p.type, p.default])).toEqual([
      ['title', 'text', ''], ['depth', 'choice', 'quick'], ['rounds', 'number', 3], ['strict', 'bool', true], ['where', 'path', ''],
    ]);
    expect(s.body.startsWith('# Probe')).toBe(true);
    expect(skillValues(s, [{ rounds: '5', strict: 'no', junk: 1 }, { depth: 'nope' }], false)).toEqual({ title: '', depth: 'quick', rounds: 5, strict: false, where: '' });
    expect(() => skillValues(s, [{ junk: 1 }], true)).toThrow(/junk: is not a parameter/);
    expect(() => coerceValue(s.params[2], 12)).toThrow(/at most 9/);
    expect(() => coerceValue(s.params[0], 'a\nb')).toThrow(/one line/);
    expect(() => coerceValue(s.params[4], 'relative/x')).toThrow(/full path/);

    const bad = (front: string): (() => unknown) => () => parseSkill('x', `---\n${front}\n---\nbody\n`);
    expect(() => parseSkill('x', 'no front matter')).toThrow(/front matter/);
    expect(() => parseSkill('x', '---\ndescription: d\n---\n')).toThrow(/no text/);
    expect(bad('name: n')).toThrow(/description is missing/);
    expect(bad('description: d\npermission_mode: bypassPermissions')).toThrow(/permission_mode must be one of/);
    expect(bad('description: d\ntools: ["Bash(rm) --dangerously"]')).toThrow(/tools must be/);
    expect(bad('description: d\nparams: [{ key: a }, { key: a }]')).toThrow(/used twice/);
    expect(bad('description: d\nparams: [{ key: a, type: choice }]')).toThrow(/options/);
    expect(bad('description: d\nparams: [{ key: a, type: number, max: 2, default: 3 }]')).toThrow(/default: must be at most 2/);
    expect(bad('description: d\ndir: /etc')).toThrow(/dir must be one of/);
  });

  it('ships a new-workload skill that loads', async () => {
    const { parseSkill } = await import('../shared/src/skills.js');
    const s = parseSkill('new-workload', readFileSync(join(REPO, 'skills', 'new-workload', 'SKILL.md'), 'utf8'));
    expect(s.params.map((p) => p.key)).toEqual(['name', 'objective', 'shape', 'depth', 'own_prompts', 'folder']);
    expect(s.dir).toBe('workloads');
  });
});

describe('the skills API', () => {
  it('lists skill folders, valid or not, and never follows a link', async () => {
    const list = (await call('GET', '/api/skills')).json.data;
    expect(list.map((s: any) => [s.id, s.error === null, s.runtime])).toEqual([['broken', false, 'missing'], ['probe', true, 'missing']]);
    expect(list[0].error).toMatch(/params\[0\]\.key/);
    const doc = (await call('GET', '/api/skills/probe')).json.data;
    expect(doc).toMatchObject({ name: 'Probe', session: 'skill-probe', terminalId: `other:${socket}/skill-probe`, values: { depth: 'quick', rounds: 3 } });
    expect(doc.text).toContain('Ask, then write');
    for (const id of ['linked', 'empty', 'nope', '..%2F..%2Fetc', 'a%20b']) expect((await call('GET', `/api/skills/${id}`)).status).toBe(404);
    expect((await call('GET', '/api/skills', undefined, false)).status).toBe(401);
  });

  it('saves values for this host, keeping only what differs from the defaults', async () => {
    const put = (values: unknown) => call('PUT', '/api/skills/probe/values', { values });
    expect((await put({ rounds: 99 })).status).toBe(422);
    expect((await put({ nope: 1 })).status).toBe(422);
    expect((await put('x')).status).toBe(422);
    expect((await put({ title: 'T' })).status).toBe(200);
    const saved = await put({ depth: 'deep', rounds: 3, strict: true });
    expect(saved.json.data.values).toEqual({ title: '', depth: 'deep', rounds: 3, strict: true, where: '' });
    expect(readFileSync(join(dir, 'config', 'skills.yaml'), 'utf8')).toMatch(/probe:\n {2}depth: deep\n$/);
    expect((await call('PUT', '/api/skills/broken/values', { values: {} })).status).toBe(422);
    expect((await call('PUT', '/api/skills/nope/values', { values: {} })).status).toBe(404);
  });

  it('spins one session per skill with the values, and stops it', async () => {
    expect((await call('POST', '/api/skills/probe/spin', { values: { rounds: 0 } })).status).toBe(422);
    expect((await call('POST', '/api/skills/broken/spin', {})).status).toBe(422);
    expect((await call('POST', '/api/skills/probe/spin', {}, false)).status).toBe(401);
    expect(tmuxRaw(socket, ['list-sessions'])).not.toContain('skill-probe');

    const run = await call('POST', '/api/skills/probe/spin', { values: { title: 'two words; $(id)', where: dir } });
    expect(run.json.data).toMatchObject({ code: 0, session: 'skill-probe', terminalId: `other:${socket}/skill-probe` });
    expect(run.json.data.output).toContain('started');
    await until(() => pane().includes('cwd='));
    const text = pane();
    expect(text).toContain('name=skill-probe');
    expect(text).toContain('mode=acceptEdits');
    expect(text).toContain('tools= Read Bash(wrk check *)');
    expect(text).toContain(`Read(/${join(skills, 'probe')}/**)`); // its own folder: read only, by rule
    expect(text).not.toContain(`boot=${join(REPO, 'help')}`.slice(0, 45)); // not an --add-dir
    expect(text).toContain('boot=Run the "Probe" skill now');
    expect(text).toContain(`cwd=${teams}`); // dir: workloads, created on demand
    expect(text).toContain(`boot=${dir}`.slice(0, 45)); // the path parameter became an --add-dir
    expect(existsSync(teams)).toBe(true);
    // the saved value (depth) and this run's values reached the pane; nothing was run by a shell
    const env = tmuxRaw(socket, ['show-environment', '-t', '=skill-probe']);
    expect(env).toContain('"depth":"deep"');
    expect(env).toContain('"title":"two words; $(id)"');
    await until(async () => (await call('GET', '/api/skills/probe')).json.data.runtime === 'up');
    expect((await call('GET', '/api/workloads')).json.data.others.map((o: any) => o.terminalId)).toContain(`other:${socket}/skill-probe`);

    const again = await call('POST', '/api/skills/probe/spin', {});
    expect(again.json.data.output).toContain('already running');
    const stopped = await call('POST', '/api/skills/probe/stop', {});
    expect(stopped.json.data.output).toContain('stopped');
    expect((await call('GET', '/api/skills/probe')).json.data.runtime).toBe('missing');
  });
});

describe('wrk', () => {
  it('lists skills, spins one with key=value, and adds a workload file to the known list', () => {
    const list = wrk(['skill']);
    expect(list.out).toContain('probe');
    expect(list.out).toContain('(invalid)');
    expect(wrk(['skill', 'probe', 'rounds=77']).code).toBe(2);
    expect(wrk(['skill', 'probe', 'nokey']).code).toBe(2);
    expect(wrk(['skill', 'nope']).code).toBe(2);
    expect(wrk(['skill', 'probe', 'rounds=7']).out).toContain('started');
    expect(tmuxRaw(socket, ['show-environment', '-t', '=skill-probe'])).toContain('"rounds":7');
    expect(wrk(['skill', 'probe', '--stop']).out).toContain('stopped');

    mkdirSync(join(dir, 'w'));
    writeFileSync(join(dir, 'w', 'workload.yaml'), 'name: added\nroles:\n  - { id: sh, kind: shell }\n');
    expect(wrk(['add', join(dir, 'w', 'workload.yaml')]).out).toContain('added added');
    expect(readFileSync(join(dir, 'state', 'known.json'), 'utf8')).toContain(join(dir, 'w', 'workload.yaml'));
    writeFileSync(join(dir, 'w', 'bad.yaml'), 'name: x\n');
    expect(wrk(['add', join(dir, 'w', 'bad.yaml')]).code).toBe(2);
  });
});
