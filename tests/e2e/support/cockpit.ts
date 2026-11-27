// One isolated cockpit for a spec file: the built backend as a child process on a free
// port, with its own state folder, config folder (and token), general settings file, tmux
// socket and a scratch workload, and the fake `claude` of the integration tests.
//
// Nothing here reads or writes the user's own cockpit: not its config folder, not its
// layouts, not the `solwrk` tmux socket, and never a workload file of the repository.
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from '@playwright/test';
import { REPO, WRK, killServer, tmuxRaw, until } from '../../helpers.js';

export { until };

/** Set by global-setup.ts: the folder of this run. Without it (one spec run on its own config) a folder is made here. */
export const ROOT_ENV = 'SOLWRK_E2E_ROOT';
/** The access token of every test cockpit. It opens nothing but them. */
export const TOKEN = 'e2e'.padEnd(43, 'E');
const STARTED = 'started.jsonl';

/** The workload most specs use: two agents (the fake `claude`, which echoes what it is sent), a worker with fronts, a shell, and a shell that exits at once. */
export const TEAM = `name: e2e
root: .
name_prefix: "e2e-"
board:
  file: ops/board/queue.jsonl
  fields: [id, title, status, owner, target, priority, objective, ts]
  status_enum: [open, claimed, blocked, done, dropped]
  columns: [status, priority, id, title, owner, target]
state:
  findings: ops/findings
  reports: ops/reports
roles:
  - { id: mgr, prompt: "builtin:mgr", boot: "builtin:mgr", pin: true }
  - { id: wrk, prompt: "builtin:worker", boot: "builtin:worker", fronts: [alpha, beta], default_up: [alpha] }
  - { id: sh, kind: shell, command: "exec sh" }
  - { id: quick, kind: shell, command: "echo bye; exit 3", default_up: false }
`;

export interface CockpitOptions {
  /** The workload file's text; `TEAM` when left out. Its `name:` must be `e2e`. */
  yaml?: string;
  /** Files of the project, by path below its root, written before the cockpit starts. */
  files?: Record<string, string>;
  /** Roles to start before the first test: `true` is the default set (`wrk up`). */
  up?: boolean | string[];
}

export interface ApiAnswer { status: number; json: any }

function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const probe = createServer();
    probe.once('error', fail);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as AddressInfo;
      probe.close(() => done(port));
    });
  });
}

const alive = (pid: number): boolean => {
  try { process.kill(pid, 0); return true; } catch { return false; }
};

export class Cockpit {
  /** The workload's name, as in the tree and in terminal ids. */
  readonly name = 'e2e';
  private constructor(
    readonly dir: string, readonly port: number, readonly socket: string, readonly file: string,
    private readonly env: NodeJS.ProcessEnv, private readonly server: ChildProcess, private readonly log: () => string,
  ) {}

  get url(): string { return `http://127.0.0.1:${this.port}`; }
  /** The sign-in link, as `run.sh` prints it. */
  get link(): string { return `${this.url}/?token=${TOKEN}`; }
  /** The project folder: the workload file is in it. */
  get root(): string { return dirname(this.file); }
  get stateDir(): string { return join(this.dir, 'state'); }
  get configDir(): string { return join(this.dir, 'config'); }
  terminalId(role: string): string { return `term:${this.name}/${role}`; }

  static async start(tag: string, options: CockpitOptions = {}): Promise<Cockpit> {
    const base = process.env[ROOT_ENV] ?? mkdtempSync(join(tmpdir(), 'solwrk-e2e-'));
    const dir = mkdtempSync(join(base, `${tag}-`));
    const socket = `solwrk-e2e-${tag}-${process.pid}`;
    const project = join(dir, 'project');
    for (const sub of [join('ops', 'board'), join('ops', 'findings'), join('ops', 'reports')]) mkdirSync(join(project, sub), { recursive: true });
    const file = join(project, 'workload.yaml');
    writeFileSync(file, options.yaml ?? TEAM);
    for (const [rel, text] of Object.entries(options.files ?? {})) {
      mkdirSync(dirname(join(project, rel)), { recursive: true });
      writeFileSync(join(project, rel), text);
    }
    mkdirSync(join(dir, 'config'), { recursive: true, mode: 0o700 });
    writeFileSync(join(dir, 'config', 'token'), `${TOKEN}\n`, { mode: 0o600 });
    mkdirSync(join(dir, 'general'), { recursive: true });
    // The shortest refresh the settings allow, and new workloads (never made here) away from the repository.
    writeFileSync(join(dir, 'general', 'solwrk.yaml'), `poll_ms: 500\nworkloads_dir: ${JSON.stringify(join(dir, 'workloads'))}\n`);

    const env: NodeJS.ProcessEnv = {
      ...process.env,
      SOLWRK_TMUX_SOCKET: socket,
      SOLWRK_STATE_DIR: join(dir, 'state'),
      SOLWRK_CONFIG_DIR: join(dir, 'config'),
      SOLWRK_GENERAL_CONFIG: join(dir, 'general', 'solwrk.yaml'),
      SOLWRK_CLAUDE: join(REPO, 'tests', 'fake-claude.sh'),
      SHELL: '/bin/sh',
    };
    // Not a pane of somebody's tmux, not a systemd unit, not the dev server's origin.
    for (const key of ['TMUX', 'TMUX_PANE', 'WRK_FILE', 'INVOCATION_ID', 'SOLWRK_DEV_ORIGIN', 'CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT']) delete env[key];

    killServer(socket); // a socket of this very name can only be a leftover of this process id
    const port = await freePort();
    let output = '';
    const server = spawn(process.execPath, [join(REPO, 'dist', 'backend', 'src', 'server.js'), '--port', String(port), '--workload', file], { env, cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
    const keep = (chunk: Buffer): void => { if (output.length < 1 << 16) output += chunk.toString('utf8'); };
    server.stdout?.on('data', keep);
    server.stderr?.on('data', keep);
    appendFileSync(join(base, STARTED), `${JSON.stringify({ pid: server.pid, port, socket })}\n`);
    const cockpit = new Cockpit(dir, port, socket, file, env, server, () => output);
    try {
      await until(async () => {
        if (server.exitCode !== null) throw new Error(`the test cockpit ended at once (code ${server.exitCode}):\n${output}`);
        try { return (await cockpit.api('GET', '/api/session')).status === 200; } catch { return false; }
      }, 40_000);
      if (options.up) cockpit.up(options.up === true ? [] : options.up);
    } catch (err) {
      await cockpit.stop();
      throw err;
    }
    return cockpit;
  }

  /** Stop the backend, end this cockpit's tmux server (its own socket only), remove its folder. */
  async stop(): Promise<void> {
    const { server } = this;
    if (server.exitCode === null && server.signalCode === null) {
      const gone = new Promise<void>((done) => server.once('exit', () => done()));
      server.kill('SIGTERM');
      const timer = setTimeout(() => server.kill('SIGKILL'), 6000); // our own child, and only if it ignores TERM
      await gone;
      clearTimeout(timer);
    }
    killServer(this.socket);
    rmSync(this.dir, { recursive: true, force: true });
  }

  /** What the backend printed, for a failure message. */
  serverLog(): string { return this.log(); }

  /** `wrk` with this cockpit's environment, in the project folder. */
  wrk(args: string[]): { code: number; out: string } {
    try {
      return { code: 0, out: execFileSync(WRK, args, { cwd: this.root, env: this.env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) };
    } catch (err) {
      const e = err as { status?: number; stdout?: string; stderr?: string };
      return { code: e.status ?? 1, out: `${e.stdout ?? ''}${e.stderr ?? ''}` };
    }
  }
  up(roles: string[] = []): void {
    const res = this.wrk(['up', this.file, ...roles]);
    if (res.code !== 0) throw new Error(`wrk up failed:\n${res.out}`);
  }
  down(roles: string[] = []): void { this.wrk(['down', this.file, ...roles]); }

  /** tmux on this cockpit's socket. */
  tmux(args: string[]): string { return tmuxRaw(this.socket, args); }
  /** Type a line into a role's pane from outside the browser (tmux send-keys), with Enter. */
  send(role: string, line: string): void {
    this.tmux(['send-keys', '-t', `=${this.name}__${role}:`, '-l', line]);
    this.tmux(['send-keys', '-t', `=${this.name}__${role}:`, 'Enter']);
  }
  /** What a role's pane shows, as tmux has it. */
  pane(role: string): string { return this.tmux(['capture-pane', '-p', '-t', `=${this.name}__${role}:`]); }
  sessions(): string[] { return this.tmux(['list-sessions', '-F', '#{session_name}']).split('\n').filter(Boolean).sort(); }

  /** A request to the backend. `token: null` sends none; a state-changing request carries the Origin a browser would send. */
  async api(method: string, path: string, body?: unknown, opts: { token?: string | null; origin?: string } = {}): Promise<ApiAnswer> {
    const headers: Record<string, string> = {};
    const token = opts.token === undefined ? TOKEN : opts.token;
    if (token !== null) headers.Authorization = `Bearer ${token}`;
    if (method !== 'GET') headers.Origin = opts.origin ?? this.url;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${this.url}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    let json: unknown = null;
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    return { status: res.status, json };
  }
  /** The role as the registry reports it now. */
  async role(id: string): Promise<any> {
    const list = (await this.api('GET', '/api/workloads')).json.data.workloads as any[];
    return list.find((w) => w.id === this.name)?.roles.find((r: any) => r.id === id);
  }
  /** A row of the board ledger, through `wrk task` in the project folder. */
  task(id: string, fields: Record<string, string | number>): void {
    const res = this.wrk(['task', id, ...Object.entries(fields).map(([k, v]) => `${k}=${v}`)]);
    if (res.code !== 0) throw new Error(`wrk task ${id} failed:\n${res.out}`);
  }
  writeFile(rel: string, text: string): void {
    mkdirSync(dirname(join(this.root, rel)), { recursive: true });
    writeFileSync(join(this.root, rel), text);
  }
  readWorkload(): string { return readFileSync(this.file, 'utf8'); }
}

/**
 * The cockpit of a spec file: started before its first test, stopped after its last. Read
 * `.it` inside a test or a hook, not at the top of the file.
 */
export function useCockpit(tag: string, options: CockpitOptions = {}): { readonly it: Cockpit } {
  const holder = { it: undefined as unknown as Cockpit };
  test.beforeAll(async () => { holder.it = await Cockpit.start(tag, options); });
  test.afterAll(async () => { await holder.it?.stop(); });
  return holder;
}

/** End what the cockpits of a run left: their backends, if still alive, and their tmux servers. */
export function sweep(root: string): void {
  const list = join(root, STARTED);
  if (!existsSync(list)) return;
  for (const line of readFileSync(list, 'utf8').split('\n').filter(Boolean)) {
    const { pid, port, socket } = JSON.parse(line) as { pid: number; port: number; socket: string };
    if (alive(pid)) {
      // Only a process that is still this run's backend: a pid can be given to another program.
      let cmd = '';
      try { cmd = readFileSync(`/proc/${pid}/cmdline`, 'utf8'); } catch { /* gone, or no /proc */ }
      if (cmd.includes(join('backend', 'src', 'server.js')) && cmd.includes(String(port))) process.kill(pid, 'SIGTERM');
    }
    killServer(socket);
  }
}
