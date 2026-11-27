import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const WRK = join(REPO, 'bin', 'wrk');

/** Point every solWrk location at throwaway places. Call before anything else. */
export function isolate(tag: string): { dir: string; socket: string } {
  const dir = mkdtempSync(join(tmpdir(), `solwrk-${tag}-`));
  const socket = `solwrk-test-${tag}-${process.pid}`;
  process.env.SOLWRK_TMUX_SOCKET = socket;
  process.env.SOLWRK_STATE_DIR = join(dir, 'state');
  process.env.SOLWRK_CONFIG_DIR = join(dir, 'config');
  process.env.SOLWRK_GENERAL_CONFIG = join(dir, 'general', 'solwrk.yaml');
  process.env.SOLWRK_CLAUDE = join(REPO, 'tests', 'fake-claude.sh');
  process.env.SHELL = '/bin/sh';
  // A developer's own provider settings must not reach the fake Claude, nor decide a test.
  for (const key of Object.keys(process.env)) if (/^(ANTHROPIC_|CLAUDE_CODE_USE_)/.test(key)) delete process.env[key];
  delete process.env.WRK_FILE;
  delete process.env.TMUX;
  return { dir, socket };
}

export const TEAM = `name: demo
root: .
board:
  file: ops/board/queue.jsonl
state:
  findings: ops/findings
  reports: ops/reports
roles:
  - { id: mgr, prompt: "builtin:mgr", boot: "builtin:mgr", pin: true }
  - { id: ask, prompt: "builtin:ask", tools: [Read, Grep] }
  - { id: wrk, prompt: "builtin:worker", boot: "builtin:worker", fronts: [alpha, beta], default_up: [alpha] }
  - { id: sh, kind: shell, command: "exec sh" }
  - { id: quick, kind: shell, command: "echo bye; exit 3", default_up: false }
`;

export function makeProject(dir: string, yaml = TEAM): string {
  const root = join(dir, 'project');
  mkdirSync(join(root, 'ops', 'board'), { recursive: true });
  mkdirSync(join(root, 'ops', 'findings'), { recursive: true });
  const file = join(root, 'workload.yaml');
  writeFileSync(file, yaml);
  return file;
}

export function wrk(args: string[], cwd = REPO): { code: number; out: string } {
  try {
    return { code: 0, out: execFileSync(WRK, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) };
  } catch (err) {
    const e = err as { status?: number; stdout?: string; stderr?: string };
    return { code: e.status ?? 1, out: `${e.stdout ?? ''}${e.stderr ?? ''}` };
  }
}

export function tmuxRaw(socket: string, args: string[]): string {
  try {
    return execFileSync('tmux', ['-L', socket, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    return '';
  }
}

export function killServer(socket: string): void {
  tmuxRaw(socket, ['kill-server']);
  // tmux leaves the dead socket file behind; remove it so test runs do not pile up
  rmSync(join(process.env.TMUX_TMPDIR ?? '/tmp', `tmux-${process.getuid?.() ?? 0}`, socket), { force: true });
}
export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

// The default wait is long on purpose. Where the repository is on NFS, a process that starts
// while many others open the same files can sit in the kernel for 5 or 10 seconds (measured:
// 24 starts of the CLI at once, slowest 11 s), and every test file starts panes in parallel.
export async function until(check: () => boolean | Promise<boolean>, ms = 25_000): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await sleep(100);
  }
  throw new Error('condition not met in time');
}
