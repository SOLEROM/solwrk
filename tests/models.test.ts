import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isolate, makeProject, TEAM, wrk } from './helpers.js';

const { dir } = isolate('models');
const { loadSettings } = await import('../shared/src/appconfig.js');
const { chooseModel, DEFAULT_MODEL_SETTINGS, ModelError } = await import('../shared/src/models.js');
const { buildRoles } = await import('../shared/src/roledefs.js');
const { checkSettings, defaultSettings, mergeSettings } = await import('../shared/src/settings.js');
const { launchArgv, parseWorkload } = await import('../shared/src/spec.js');
const { claudeModels, localModels, modelsView } = await import('../backend/src/models.js');

const LOCAL = { model_source: 'local' as const, local_model_url: 'http://127.0.0.1:11434', local_model: 'qwen3.5:9b' };
const parse = (yaml: string) => parseWorkload(yaml, join(dir, 'project', 'workload.yaml'));
const withDefaults = (lines: string): string => TEAM.replace('root: .', `root: .\ndefaults:\n${lines}`);
makeProject(dir);

/** A stand-in for a model server: answers each path with what `routes` holds, 404 otherwise. */
let routes: Record<string, unknown> = {};
let lastHeaders: http.IncomingHttpHeaders = {};
const server = http.createServer((req, res) => {
  lastHeaders = req.headers;
  const body = routes[req.url ?? ''];
  res.writeHead(body === undefined ? 404 : 200, { 'Content-Type': 'application/json' });
  res.end(typeof body === 'string' ? body : JSON.stringify(body ?? {}));
});
let url = '';
beforeAll(async () => {
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('the model a role starts with', () => {
  it('is the role\'s own under the Claude source, with nothing added to the environment', () => {
    expect(chooseModel(null, null, DEFAULT_MODEL_SETTINGS)).toEqual({ source: 'claude', model: null, env: {} });
    expect(chooseModel(null, 'opus', DEFAULT_MODEL_SETTINGS)).toEqual({ source: 'claude', model: 'opus', env: {} });
    expect(chooseModel('claude', 'opus', LOCAL)).toMatchObject({ source: 'claude', env: {} }); // the workload wins over the app setting
  });

  it('is a model of the local server under the local source, reached through the environment', () => {
    const env = { ANTHROPIC_BASE_URL: 'http://127.0.0.1:11434', ANTHROPIC_AUTH_TOKEN: 'ollama', ANTHROPIC_API_KEY: '' };
    expect(chooseModel(null, null, LOCAL)).toEqual({ source: 'local', model: 'qwen3.5:9b', env });
    expect(chooseModel('local', 'gemma4:31b', DEFAULT_MODEL_SETTINGS)).toEqual({ source: 'local', model: 'gemma4:31b', env });
    expect(() => chooseModel('local', null, DEFAULT_MODEL_SETTINGS)).toThrow(ModelError);
    expect(() => chooseModel('local', null, DEFAULT_MODEL_SETTINGS)).toThrow(/none is named/);
    // a Claude model left in a file whose source became local is refused, not sent to the local server
    for (const model of ['opus', 'claude-opus-5-5']) expect(() => chooseModel(null, model, LOCAL)).toThrow(/a Claude model, but the model source is local/);
  });
});

describe('the model settings', () => {
  it('default to Claude Code and the usual Ollama address', () => {
    expect(defaultSettings()).toMatchObject(DEFAULT_MODEL_SETTINGS);
  });

  it('are checked: a source of the two, a server address without a path, a model name', () => {
    const good = checkSettings({ model_source: 'local', local_model_url: 'http://box.lan:8080', local_model: 'library/qwen3.5:9b' });
    expect(good.errors).toEqual([]);
    expect(good.values).toEqual({ model_source: 'local', local_model_url: 'http://box.lan:8080', local_model: 'library/qwen3.5:9b' });
    const bad = checkSettings({ model_source: 'cloud', local_model_url: 'http://box.lan/v1', local_model: 'two words' });
    expect(bad.errors.map((e) => e.split(':')[0])).toEqual(['model_source', 'local_model_url', 'local_model']);
    expect(bad.values).toEqual({});
    for (const local_model_url of ['file:///etc/passwd', 'http://a b', 'http://user@host', 11434]) expect(checkSettings({ local_model_url }).errors).toHaveLength(1);
  });

  it('let the local layer replace the general one', () => {
    expect(mergeSettings({ model_source: 'local', local_model: 'a' }, { local_model: 'b' })).toMatchObject({ model_source: 'local', local_model: 'b' });
  });
});

describe('the model source of a workload', () => {
  it('is not set unless the file says so, and must be one of the two', () => {
    expect(parse(TEAM).modelSource).toBeNull();
    expect(parse(withDefaults('  model_source: local\n  model: "qwen3.5:9b"')).modelSource).toBe('local');
    expect(() => parse(withDefaults('  model_source: ollama'))).toThrow(/:4: defaults\.model_source must be one of: claude, local/);
  });

  it('passes the chosen model, not the role\'s, as --model', () => {
    const w = parse(TEAM);
    const ask = w.roles.find((r) => r.id === 'ask')!;
    expect(launchArgv(w, ask, {})).not.toContain('--model');
    expect(launchArgv(w, ask, {}, 'qwen3.5:9b').slice(-2)).toEqual(['--model', 'qwen3.5:9b']);
  });

  it('shows in the roles view: the model, its source, and the server in the command line', () => {
    const w = parse(withDefaults('  model_source: local'));
    const [mgr, , , , sh] = buildRoles(w, LOCAL).roles;
    expect(mgr).toMatchObject({ model: 'qwen3.5:9b', modelSource: 'local', error: null });
    expect(mgr.launch).toMatch(/^ANTHROPIC_BASE_URL=http:\/\/127\.0\.0\.1:11434 claude --name mgr .* --model qwen3\.5:9b <boot turn>$/);
    expect(sh).toMatchObject({ model: null, modelSource: null });
    // no model named anywhere: the role says why it would not start
    expect(buildRoles(w).roles[0]).toMatchObject({ model: null, modelSource: 'local', error: expect.stringMatching(/none is named/) });
    // the app setting decides for a file that names no source
    expect(buildRoles(parse(TEAM), LOCAL).roles[0]).toMatchObject({ modelSource: 'local', model: 'qwen3.5:9b' });
    expect(buildRoles(parse(TEAM)).roles[0]).toMatchObject({ modelSource: 'claude', model: null });
    expect(buildRoles(parse(TEAM)).roles[0].launch).toMatch(/^claude --name mgr/);
  });
});

describe('wrk launch', () => {
  const file = join(dir, 'project', 'workload.yaml');
  const launch = (role: string): { code: number; out: string } => wrk(['launch', file, role]);
  const settings = (text: string): void => {
    mkdirSync(join(dir, 'config'), { recursive: true });
    writeFileSync(join(dir, 'config', 'config.yaml'), text);
  };

  it('starts a Claude role as before when nothing asks for a local model', () => {
    const res = launch('ask');
    expect(res.out).toContain('name=ask');
    expect(res.out).not.toMatch(/model=|local=/);
  });

  it('points Claude at the local server and names the model when the app settings say local', () => {
    settings(`model_source: local\nlocal_model_url: ${LOCAL.local_model_url}\nlocal_model: "qwen3.5:9b"\n`);
    expect(loadSettings()).toMatchObject(LOCAL);
    // what the starting shell has for another provider must not reach the role
    Object.assign(process.env, { CLAUDE_CODE_USE_BEDROCK: '1', ANTHROPIC_MODEL: 'opus', ANTHROPIC_API_KEY: 'sk-real' });
    const res = launch('ask');
    for (const key of ['CLAUDE_CODE_USE_BEDROCK', 'ANTHROPIC_MODEL', 'ANTHROPIC_API_KEY']) delete process.env[key];
    expect(res.out).toContain('model=qwen3.5:9b');
    expect(res.out).toContain('local=http://127.0.0.1:11434 token=ollama key=[] bedrock=[] alias=[]');
  });

  it('refuses a role of the local source that has no model, and says what to set', () => {
    settings('model_source: local\n');
    const res = launch('ask');
    expect(res.code).toBe(2);
    expect(res.out).toMatch(/role ask uses a local model, but none is named/);
    expect(res.out).not.toContain('FAKE-CLAUDE');
    writeFileSync(file, withDefaults('  model: opus'));
    expect(launch('ask').out).toMatch(/role ask has the model "opus", a Claude model, but the model source is local/);
    writeFileSync(file, TEAM);
  });

  it('lets the workload file choose Claude Code where the app setting says local', () => {
    writeFileSync(file, withDefaults('  model_source: claude\n  model: opus'));
    const res = launch('ask');
    expect(res.out).toContain('model=opus');
    expect(res.out).not.toContain('local=');
    writeFileSync(file, TEAM);
    rmSync(join(dir, 'config', 'config.yaml'));
  });
});

describe('the list of Claude models', () => {
  it('is the built-in names without an API key, and nobody is asked', async () => {
    lastHeaders = {};
    const view = await claudeModels('', url);
    expect(view).toMatchObject({ listed: false, error: null });
    expect(view.models.slice(0, 4)).toEqual(['fable', 'opus', 'sonnet', 'haiku']);
    expect(lastHeaders).toEqual({});
  });

  it('adds what Anthropic lists for the key, after the built-in names and once each', async () => {
    routes = { '/v1/models?limit=100': { data: [{ id: 'claude-opus-5-5' }, { id: 'claude-sonnet-4-9' }, { id: 'claude-opus-6-0' }, { id: 'bad name' }] } };
    const view = await claudeModels('sk-test', url);
    expect(lastHeaders['x-api-key']).toBe('sk-test');
    expect(view).toMatchObject({ listed: true, error: null });
    expect(view.models.slice(0, 4)).toEqual(['fable', 'opus', 'sonnet', 'haiku']);
    expect(view.models.slice(-2)).toEqual(['claude-sonnet-4-9', 'claude-opus-6-0']);
    expect(view.models.filter((m) => m === 'claude-opus-5-5')).toHaveLength(1);
  });

  it('keeps the built-in names and says why when the list cannot be read; the key is not in the answer', async () => {
    routes = {};
    const view = await claudeModels('sk-secret', url);
    expect(view.listed).toBe(false);
    expect(view.models).toContain('opus');
    expect(view.error).toContain('it answered 404');
    expect(JSON.stringify(view)).not.toContain('sk-secret');
  });
});

describe('the list of local models', () => {
  it('is read from Ollama, with size and parameters, sorted, and only what is a model name', async () => {
    routes = { '/api/tags': { models: [
      { name: 'qwen3.5:9b', size: 6594474711, details: { parameter_size: '9.7B' } },
      { name: 'gemma3:4b', size: 338801804 },
      { name: 'qwen3.5:9b', size: 1 }, { name: '<img src=x>' }, { name: 7 }, 'text', null,
    ] } };
    expect(await localModels(url)).toEqual({ url, error: null, models: [
      { name: 'gemma3:4b', size: '339 MB', params: null }, { name: 'qwen3.5:9b', size: '6.6 GB', params: '9.7B' },
    ] });
  });

  it('falls back to an OpenAI-style list, and says why when no list can be had', async () => {
    routes = { '/v1/models': { data: [{ id: 'local/coder-7b' }, { id: '' }] } };
    expect(await localModels(url)).toEqual({ url, error: null, models: [{ name: 'local/coder-7b', size: null, params: null }] });
    routes = { '/api/tags': 'not json', '/v1/models': { data: 'x' } };
    const none = await localModels(url);
    expect(none.models).toEqual([]);
    expect(none.error).toContain(`The local model server at ${url} could not be asked`);
    const gone = http.createServer();
    await new Promise<void>((done) => gone.listen(0, '127.0.0.1', done));
    const closed = `http://127.0.0.1:${(gone.address() as AddressInfo).port}`;
    await new Promise((done) => gone.close(done));
    const down = await localModels(closed);
    expect(down.models).toEqual([]);
    expect(down.error).toContain('nothing listens there');
  });

  it('is asked at the address of the app settings', async () => {
    routes = { '/api/tags': { models: [{ name: 'llama3.2:3b' }] } };
    mkdirSync(join(dir, 'config'), { recursive: true });
    writeFileSync(join(dir, 'config', 'config.yaml'), `model_source: local\nlocal_model_url: ${url}\nlocal_model: "llama3.2:3b"\n`);
    const view = await modelsView();
    expect(view).toMatchObject({ source: 'local', localModel: 'llama3.2:3b', local: { url, error: null, models: [{ name: 'llama3.2:3b' }] } });
    expect(view.claude.models).toEqual(expect.arrayContaining(['opus', 'sonnet', 'haiku']));
  });
});
