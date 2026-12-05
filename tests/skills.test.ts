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

const WRK_READ = ['Bash(wrk status *)', 'Bash(wrk check *)', 'Bash(wrk ls)'];
/** The seven skills of 2026-11-27: mode, tools, and the parameters after `workload` and `file`. */
const SHIPPED: Record<string, { mode: string; tools: string[]; params: [string, string, string | number | boolean][] }> = {
  'review-workload': {
    mode: 'default', tools: ['Read', 'Grep', 'Glob', 'Bash(wrk check *)', 'Bash(wrk ls)', 'Bash(wrk status *)'],
    params: [['focus', 'choice', 'everything'], ['strict', 'bool', false]],
  },
  'tune-prompt': {
    mode: 'acceptEdits', tools: ['Read', 'Write', 'Edit', 'Grep', 'Glob', 'Bash(wrk check *)', 'Bash(wrk status *)', 'Bash(wrk ls)'],
    params: [['role', 'text', ''], ['problem', 'text', ''], ['backup', 'bool', true]],
  },
  'plan-board': {
    mode: 'default', tools: ['Read', 'Grep', 'Glob', 'Bash(wrk task --workload *)', 'Bash(wrk next --workload *)', 'Bash(wrk fold --workload *)', ...WRK_READ],
    params: [['objective', 'text', ''], ['source', 'text', ''], ['max_tasks', 'number', 12], ['depth', 'choice', 'standard']],
  },
  'groom-board': {
    mode: 'default', tools: ['Read', 'Grep', 'Glob', ...WRK_READ, 'Bash(wrk fold --workload *)', 'Bash(wrk next --workload *)', 'Bash(wrk task --workload *)', 'Bash(date -u)'],
    params: [['fix', 'bool', false], ['stale_hours', 'number', 24]],
  },
  'triage-findings': {
    mode: 'acceptEdits', tools: ['Read', 'Write', 'Grep', 'Glob', ...WRK_READ, 'Bash(wrk task --workload *)'],
    params: [['tasks', 'bool', false], ['since', 'choice', 'everything']],
  },
  handoff: {
    mode: 'acceptEdits', tools: ['Read', 'Write', 'Grep', 'Glob', ...WRK_READ],
    params: [['roles', 'text', ''], ['length', 'choice', 'short'], ['logs', 'bool', true]],
  },
  'why-stuck': {
    mode: 'default', tools: ['Read', 'Grep', 'Glob', ...WRK_READ],
    params: [['role', 'text', ''], ['symptom', 'choice', 'decide from what you see']],
  },
};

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

  it('ships an add-role skill that loads, with the narrowest tools and the workload as a path', async () => {
    const { parseSkill } = await import('../shared/src/skills.js');
    const text = readFileSync(join(REPO, 'skills', 'add-role', 'SKILL.md'), 'utf8');
    const s = parseSkill('add-role', text);
    expect(s).toMatchObject({ name: 'add-role', dir: 'workloads', permissionMode: 'acceptEdits', model: null });
    expect(s.tools).toEqual(['Read', 'Write', 'Edit', 'Grep', 'Glob', 'Bash(wrk check *)', 'Bash(wrk ls)']); // no plain Bash, no wrk up
    expect(s.params.map((p) => [p.key, p.type, p.default])).toEqual([
      ['workload', 'path', ''], ['file', 'text', ''], ['kind', 'choice', 'decide in the interview'], ['role', 'text', ''], ['own_prompt', 'bool', true],
    ]);
    expect(s.params[2].options).toEqual(['decide in the interview', 'scribe', 'explainer', 'worker', 'worker with fronts', 'other agent', 'shell']);
    for (const p of s.params) expect(p.desc.length, p.key).toBeGreaterThan(40);
    expect(text).not.toMatch(/^model:/m);
    // what the text must hold the agent to
    for (const must of ['wrk check', 'Ask for a clear yes', 'Never overwrite', 'Never write the whole file', 'One permission mode', '`findings` and `reports`', 'never starts work on its own', 'No secrets', 'Do not run `wrk up`', 'wrk up <workload> <role>', 'were not touched']) {
      expect(s.body, must).toContain(must);
    }
    // only template variables the manual knows are named in it
    const known = [...readFileSync(join(REPO, 'help', 'guide', 'prompts.md'), 'utf8').matchAll(/\{\{([a-z_]+)\}\}/g)].map((m) => m[1]);
    for (const m of s.body.matchAll(/\{\{([a-z_]+)\}\}/g)) expect(known, m[0]).toContain(m[1]);
  });

  it('ships a status-report skill that loads: a reader with one file to write, and the workload as add-role takes it', async () => {
    const { parseSkill } = await import('../shared/src/skills.js');
    const text = readFileSync(join(REPO, 'skills', 'status-report', 'SKILL.md'), 'utf8');
    const s = parseSkill('status-report', text);
    expect(s).toMatchObject({ name: 'status-report', dir: 'workloads', permissionMode: 'acceptEdits', model: null });
    // no Edit, no plain Bash, and no board command: it appends no row, and reads the ledger file itself
    expect(s.tools).toEqual(['Read', 'Write', 'Grep', 'Glob', 'Bash(wrk status *)', 'Bash(wrk check *)', 'Bash(wrk ls)']);
    expect(s.params.map((p) => [p.key, p.type, p.default])).toEqual([
      ['workload', 'path', ''], ['file', 'text', ''], ['period', 'choice', 'since the last report'], ['length', 'choice', 'full'], ['focus', 'text', ''], ['write', 'bool', true],
    ]);
    expect(s.params[2].options).toEqual(['since the last report', 'today', '7 days', 'everything']);
    expect(s.params[3].options).toEqual(['short', 'full']);
    for (const p of s.params) expect(p.desc.length, p.key).toBeGreaterThan(40);
    expect(text).not.toMatch(/^model:/m);
    // the workload arrives exactly as add-role takes it
    const addRole = parseSkill('add-role', readFileSync(join(REPO, 'skills', 'add-role', 'SKILL.md'), 'utf8'));
    for (const i of [0, 1]) expect({ ...s.params[i], desc: '' }).toEqual({ ...addRole.params[i], desc: '' });
    expect(s.params[1].desc).toBe(addRole.params[1].desc);
    // what the text must hold the agent to
    for (const must of [
      'wrk status <path to the workload file>', 'wrk check <path to the workload file>', 'Do not run `wrk task`, `wrk next` or `wrk fold`', 'only as `--workload <file>`', 'a later row wins',
      'Only what the files say', 'Traceable', 'No change is a result', 'Malformed rows are reported, not read', 'never guess', 'status-YYYY-MM-DD.md', 'Never\noverwrite',
      'Board read to', 'has no `findings` key', 'no `reports` state key', 'ask once', 'Do not ask whether to write', 'so they can be copied', 'propose no new task', 'were not touched',
    ]) expect(s.body, must).toContain(must);
    expect(s.body).not.toMatch(/\{\{[a-z_]+\}\}/); // the text is no template
    expect(s.body).not.toMatch(/take no workload/); // they do, as --workload
  });

  it('ships seven more skills for a workload: each loads, with exactly these tools and parameters', async () => {
    const { parseSkill } = await import('../shared/src/skills.js');
    const { WORKLOAD_SKILLS } = await import('../shared/src/skillstart.js');
    const load = (id: string) => parseSkill(id, readFileSync(join(REPO, 'skills', id, 'SKILL.md'), 'utf8'));
    const addRole = load('add-role');
    for (const [id, want] of Object.entries(SHIPPED)) {
      const s = load(id);
      expect(s, id).toMatchObject({ name: id, dir: 'workloads', permissionMode: want.mode, model: null });
      expect(s.tools, id).toEqual(want.tools); // the security surface: what runs without a question
      expect(s.params.map((p) => [p.key, p.type, p.default]), id).toEqual([['workload', 'path', ''], ['file', 'text', ''], ...want.params]);
      // the workload arrives exactly as add-role takes it, and the description names the menu entry
      for (const i of [0, 1]) expect({ ...s.params[i], desc: '' }, id).toEqual({ ...addRole.params[i], desc: '' });
      expect(s.params[1].desc, id).toBe(addRole.params[1].desc);
      const entry = WORKLOAD_SKILLS.find((e) => e.skill === id);
      expect(s.params[0].desc, id).toContain(`"${entry?.label}" in a workload's menu fills it in.`);
      expect(s.params[0].desc, id).toContain('The folder that holds the workload file. A full path or one that starts with "~/"; it must exist.');
      for (const p of s.params) expect(p.desc.length, `${id}.${p.key}`).toBeGreaterThan(40);
    }
    expect(Object.keys(SHIPPED).sort()).toEqual(WORKLOAD_SKILLS.map((e) => e.skill).filter((id) => id !== 'add-role' && id !== 'status-report').sort());
  });

  it('holds every workload skill to the full path of the workload file, and approves no log or tmux command', async () => {
    const { parseSkill } = await import('../shared/src/skills.js');
    const { WORKLOAD_SKILLS } = await import('../shared/src/skillstart.js');
    const ids = WORKLOAD_SKILLS.map((e) => e.skill);
    for (const id of ids) {
      const s = parseSkill(id, readFileSync(join(REPO, 'skills', id, 'SKILL.md'), 'utf8'));
      for (const tool of s.tools) {
        expect(tool, id).not.toBe('Bash'); // never every command
        expect(tool, id).not.toMatch(/tmux|wrk logs|wrk (up|down|restart|forget|add|skill|attach)/);
        // a board command is approved only in the form that names the workload
        if (/wrk (task|next|fold)/.test(tool)) expect(tool, id).toMatch(/^Bash\(wrk (task|next|fold) --workload \*\)$/);
      }
      // no command with the bare name of the workload: `wrk status <name>` falls back to another workload when the name is not known
      expect(s.body, id).not.toMatch(/wrk (status|check|logs) <(workload )?name>|--workload <name/);
      // a skill that reads `wrk status` checks whose board it got
      if (s.tools.includes('Bash(wrk status *)')) expect(s.body, id).toMatch(/It must be your file; if it is another,\s+stop and say so|it must\s+show the path of your file/);
      // the other skills are named by their ids
      for (const m of s.body.matchAll(/`([a-z]+-[a-z]+)`(?: skill| finds| rewrites| for | is the skill|:| when a role)/g)) {
        if (!/^(wrk|name|front|role|task|state|skill)-/.test(m[1])) expect([...ids, 'new-workload'], `${id} names ${m[1]}`).toContain(m[1]);
      }
    }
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

  it('spins the shipped add-role for a workload: its folder becomes a place to edit, and no value is saved', async () => {
    const { ADD_ROLE, planWorkloadSkill } = await import('../shared/src/skillstart.js');
    const planAddRole = (list: Parameters<typeof planWorkloadSkill>[1], w: { id: string; file: string }) => planWorkloadSkill(ADD_ROLE, list, w);
    skill('add-role', readFileSync(join(REPO, 'skills', 'add-role', 'SKILL.md'), 'utf8'));
    const team = join(dir, 'night team');
    mkdirSync(team);
    const workload = { id: 'night', file: join(team, 'night.workload.yaml') };
    writeFileSync(workload.file, 'name: night\nroles:\n  - { id: sh, kind: shell }\n');
    const before = readFileSync(join(dir, 'config', 'skills.yaml'), 'utf8');

    const plan = planAddRole((await call('GET', '/api/skills')).json.data, workload);
    expect(plan).toEqual({ do: 'spin', values: { workload: team, file: 'night.workload.yaml' } });
    const run = await call('POST', '/api/skills/add-role/spin', { values: (plan as { values: unknown }).values });
    expect(run.json.data).toMatchObject({ code: 0, session: 'skill-add-role', terminalId: `other:${socket}/skill-add-role` });
    const shown = (): string => tmuxRaw(socket, ['capture-pane', '-p', '-J', '-t', '=skill-add-role:']);
    await until(() => shown().includes('cwd='));
    expect(shown()).toContain('name=skill-add-role');
    expect(shown()).toContain('mode=acceptEdits');
    expect(shown()).toContain('tools= Read Write Edit Grep Glob Bash(wrk check *) Bash(wrk ls)');
    expect(shown()).toContain(`boot=${team}`.slice(0, 45)); // the workload's folder became an --add-dir
    expect(shown()).toContain(`cwd=${teams}`);
    const env = tmuxRaw(socket, ['show-environment', '-t', '=skill-add-role']);
    expect(env).toContain(`"workload":${JSON.stringify(team)}`);
    expect(env).toContain('"file":"night.workload.yaml"');
    expect(env).toContain('"kind":"decide in the interview"');
    expect(readFileSync(join(dir, 'config', 'skills.yaml'), 'utf8')).toBe(before); // the values of a spin are not saved
    expect((await call('GET', '/api/skills/add-role')).json.data.values).toMatchObject({ workload: '', file: '' });

    // the one session runs: the entry opens it, for whichever workload it is asked
    await until(async () => (await call('GET', '/api/skills/add-role')).json.data.runtime === 'up');
    const again = planAddRole((await call('GET', '/api/skills')).json.data, { id: 'other', file: join(dir, 'w', 'workload.yaml') });
    expect(again).toMatchObject({ do: 'open', terminalId: `other:${socket}/skill-add-role` });
    expect((await call('POST', '/api/skills/add-role/spin', { values: { workload: dir } })).json.data.output).toContain('already running');
    expect(tmuxRaw(socket, ['show-environment', '-t', '=skill-add-role'])).toContain(`"workload":${JSON.stringify(team)}`);

    // a folder that is not a full path is refused before anything starts
    expect((await call('POST', '/api/skills/add-role/stop', {})).json.data.output).toContain('stopped');
    expect((await call('POST', '/api/skills/add-role/spin', { values: { workload: 'teams/night' } })).status).toBe(422);
    expect(tmuxRaw(socket, ['list-sessions'])).not.toContain('skill-add-role');
  });

  it('spins the shipped new-workload in the folder the dialog names, and in the folder for new workloads without one', async () => {
    const { planNewWorkloadSkill } = await import('../shared/src/skillstart.js');
    skill('new-workload', readFileSync(join(REPO, 'skills', 'new-workload', 'SKILL.md'), 'utf8'));
    const target = join(dir, 'my teams');
    mkdirSync(target);
    const before = readFileSync(join(dir, 'config', 'skills.yaml'), 'utf8');
    const shown = (): string => tmuxRaw(socket, ['capture-pane', '-p', '-J', '-t', '=skill-new-workload:']);

    const plan = planNewWorkloadSkill((await call('GET', '/api/skills')).json.data, { name: 'docs', folder: target });
    expect(plan).toEqual({ do: 'spin', values: { folder: target, name: 'docs' } });
    const run = await call('POST', '/api/skills/new-workload/spin', { values: (plan as { values: unknown }).values });
    expect(run.json.data).toMatchObject({ code: 0, session: 'skill-new-workload', terminalId: `other:${socket}/skill-new-workload` });
    await until(() => shown().includes('cwd='));
    expect(shown()).toContain(`cwd=${target}`); // the session starts where the workload is saved
    expect(shown()).toContain('name=skill-new-workload');
    const env = tmuxRaw(socket, ['show-environment', '-t', '=skill-new-workload']);
    expect(env).toContain(`"folder":${JSON.stringify(target)}`);
    expect(env).toContain('"name":"docs"');
    expect(readFileSync(join(dir, 'config', 'skills.yaml'), 'utf8')).toBe(before); // the values of a spin are not saved

    // no folder, or one that does not exist: the folder for new workloads
    for (const folder of ['', join(dir, 'not there')]) {
      expect((await call('POST', '/api/skills/new-workload/stop', {})).json.data.output).toContain('stopped');
      expect((await call('POST', '/api/skills/new-workload/spin', { values: { folder } })).json.data.code).toBe(0);
      await until(() => shown().includes('cwd='));
      expect(shown(), folder).toContain(`cwd=${teams}`);
    }
    expect((await call('POST', '/api/skills/new-workload/stop', {})).json.data.output).toContain('stopped');
  });

  it('spins the shipped status-report for a workload, with the tools of a reader and the saved period', async () => {
    const { STATUS_REPORT, planWorkloadSkill } = await import('../shared/src/skillstart.js');
    skill('status-report', readFileSync(join(REPO, 'skills', 'status-report', 'SKILL.md'), 'utf8'));
    const team = join(dir, 'report team');
    mkdirSync(join(team, 'reports'), { recursive: true });
    const workload = { id: 'rep', file: join(team, 'workload.yaml') };
    writeFileSync(workload.file, 'name: rep\nstate:\n  reports: reports\nroles:\n  - { id: sh, kind: shell }\n');
    expect((await call('PUT', '/api/skills/status-report/values', { values: { period: '7 days', file: 'old.workload.yaml' } })).status).toBe(200);
    expect((await call('PUT', '/api/skills/status-report/values', { values: { period: 'last month' } })).status).toBe(422);
    const before = readFileSync(join(dir, 'config', 'skills.yaml'), 'utf8');

    const plan = planWorkloadSkill(STATUS_REPORT, (await call('GET', '/api/skills')).json.data, workload);
    expect(plan).toEqual({ do: 'spin', values: { workload: team, file: '' } }); // the saved file name of another workload is cleared
    const run = await call('POST', '/api/skills/status-report/spin', { values: (plan as { values: unknown }).values });
    expect(run.json.data).toMatchObject({ code: 0, session: 'skill-status-report', terminalId: `other:${socket}/skill-status-report` });
    const shown = (): string => tmuxRaw(socket, ['capture-pane', '-p', '-J', '-t', '=skill-status-report:']);
    await until(() => shown().includes('cwd='));
    expect(shown()).toContain('name=skill-status-report');
    expect(shown()).toContain('mode=acceptEdits');
    expect(shown()).toContain('tools= Read Write Grep Glob Bash(wrk status *) Bash(wrk check *) Bash(wrk ls)');
    expect(shown()).not.toContain(' Edit ');
    expect(shown()).toContain(`boot=${team}`.slice(0, 45)); // the workload's folder became an --add-dir, so the report can be written
    const env = tmuxRaw(socket, ['show-environment', '-t', '=skill-status-report']);
    expect(env).toContain(`"workload":${JSON.stringify(team)}`);
    expect(env).toContain('"file":""');
    expect(env).toContain('"period":"7 days"'); // saved on this host
    expect(env).toContain('"length":"full"');
    expect(env).toContain('"write":true');
    expect(readFileSync(join(dir, 'config', 'skills.yaml'), 'utf8')).toBe(before);

    await until(async () => (await call('GET', '/api/skills/status-report')).json.data.runtime === 'up');
    expect(planWorkloadSkill(STATUS_REPORT, (await call('GET', '/api/skills')).json.data, workload)).toMatchObject({ do: 'open', terminalId: `other:${socket}/skill-status-report` });
    expect((await call('POST', '/api/skills/status-report/stop', {})).json.data.output).toContain('stopped');
    expect((await call('PUT', '/api/skills/status-report/values', { values: {} })).status).toBe(200); // leave no saved value behind
  });

  it('spins each of the seven for a workload through the API, with its tools, the workload and, from a role, the role', async () => {
    const { WORKLOAD_SKILLS, planWorkloadSkill, roleSkillEntries } = await import('../shared/src/skillstart.js');
    const team = join(dir, 'seven team');
    mkdirSync(team);
    const workload = { id: 'seven', file: join(team, 'seven.workload.yaml') };
    writeFileSync(workload.file, 'name: seven\nroles:\n  - { id: sh, kind: shell }\n');
    const before = readFileSync(join(dir, 'config', 'skills.yaml'), 'utf8');
    // what a role's menu hands over: the id of the file for tune-prompt, the id of the session for why-stuck
    const fromRole = Object.fromEntries(roleSkillEntries({ id: 'wrk-api', front: 'api', kind: 'claude' }).map((one) => [one.entry.skill, one.extra]));
    expect(fromRole).toEqual({ 'tune-prompt': { role: 'wrk' }, 'why-stuck': { role: 'wrk-api' } });

    for (const [id, want] of Object.entries(SHIPPED)) {
      const entry = WORKLOAD_SKILLS.find((e) => e.skill === id)!;
      skill(id, readFileSync(join(REPO, 'skills', id, 'SKILL.md'), 'utf8'));
      const extra = fromRole[id] ?? {};
      const plan = planWorkloadSkill(entry, (await call('GET', '/api/skills')).json.data, workload, extra);
      expect(plan, id).toEqual({ do: 'spin', values: { ...extra, workload: team, file: 'seven.workload.yaml' } });
      const run = await call('POST', `/api/skills/${id}/spin`, { values: (plan as { values: unknown }).values });
      expect(run.json.data, id).toMatchObject({ code: 0, session: `skill-${id}`, terminalId: `other:${socket}/skill-${id}` });
      const shown = (): string => tmuxRaw(socket, ['capture-pane', '-p', '-J', '-t', `=skill-${id}:`]);
      await until(() => shown().includes('cwd='));
      expect(shown(), id).toContain(`name=skill-${id}`);
      expect(shown(), id).toContain(`mode=${want.mode}`);
      expect(shown(), id).toContain(`tools= ${want.tools.join(' ')} Read(/`); // these, then only the read-only folders
      expect(shown(), id).toContain(`boot=${team}`.slice(0, 45)); // the workload's folder became an --add-dir
      expect(shown(), id).toContain(`cwd=${teams}`);
      const env = tmuxRaw(socket, ['show-environment', '-t', `=skill-${id}`]);
      expect(env, id).toContain(`"workload":${JSON.stringify(team)}`);
      expect(env, id).toContain('"file":"seven.workload.yaml"');
      for (const [key, , value] of want.params) expect(env, `${id}.${key}`).toContain(`${JSON.stringify(key)}:${JSON.stringify(extra[key] ?? value)}`);

      // the one session runs: the entry opens it; stopped, nothing is left
      await until(async () => (await call('GET', `/api/skills/${id}`)).json.data.runtime === 'up');
      expect(planWorkloadSkill(entry, (await call('GET', '/api/skills')).json.data, workload), id).toMatchObject({ do: 'open', terminalId: `other:${socket}/skill-${id}` });
      expect((await call('POST', `/api/skills/${id}/stop`, {})).json.data.output, id).toContain('stopped');
    }
    expect(readFileSync(join(dir, 'config', 'skills.yaml'), 'utf8')).toBe(before); // the values of a spin are not saved
    // a value that is not one of the skill's is refused before anything starts
    expect((await call('POST', '/api/skills/handoff/spin', { values: { workload: team, role: 'mgr' } })).status).toBe(422);
    expect(tmuxRaw(socket, ['list-sessions'])).not.toContain('skill-handoff');
  }, 120_000);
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
