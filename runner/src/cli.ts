#!/usr/bin/env node
// wrk — the solWrk runner. Reads one workload.yaml and keeps its team of terminals in tmux.
import { spawnSync } from 'node:child_process';
import { accessSync, constants, existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { appendRow, checkRow, foldFile, formatTable, nextTask, rowFromPairs } from '../../shared/src/board.js';
import { hiddenWorkloadFiles, hideWorkloadFile, knownWorkloadFiles, rememberWorkloadFile } from '../../shared/src/known.js';
import { tmuxConfFile, tmuxSocket } from '../../shared/src/paths.js';
import { listSkillIds, loadSkill, savedSkillValues, SkillError, skillLaunch, skillSession, skillValues } from '../../shared/src/skills.js';
import { launchArgv, loadWorkload, SpecError, type Workload } from '../../shared/src/spec.js';
import { newWorkloadDir } from '../../backend/src/config.js';
import { skillDown, skillUp } from './skillops.js';
import { down, findRoles, restart, roleStates, up, type RoleResult } from './ops.js';

const HELP = `wrk — run a standing team of agents and shells from one workload.yaml

  wrk ls                               workload files under this directory, and known ones
  wrk up      [workload] [roles…]      start missing roles (the default set if none named)
  wrk down    [workload] [roles…]      stop the named roles, or the whole workload
  wrk restart [workload] roles…        respawn roles in place
  wrk attach  [workload] role          attach this terminal to a role (detach: Ctrl-b d)
  wrk status  [workload]               the folded board, and each role: up / exited / missing
  wrk task ID key=value …              append a row to the board ledger
  wrk next [front]                     the top open, dependency-clear task
  wrk fold                             the folded board as JSON
  wrk check   [workload]               validate a workload file and print what it expands to
  wrk forget  [workload]               take a workload off the menu (the file stays)
  wrk add     FILE                     put a workload file on the menu without starting it
  wrk skill                            the skills in the solWrk folder
  wrk skill NAME [key=value …]         spin a skill: one Claude session in tmux (see skills/)
  wrk skill NAME --stop                end that session

[workload] is a path to a workload file or the name of a known workload. Without it, wrk
uses $WRK_FILE (set inside every pane) or the workload.yaml found from this directory up.`;

class UsageError extends Error {}

function findUp(start: string): string | null {
  for (let dir = start; ; dir = dirname(dir)) {
    const candidate = join(dir, 'workload.yaml');
    if (existsSync(candidate)) return candidate;
    if (dir === dirname(dir)) return null;
  }
}

function findDown(start: string, depth = 4, found: string[] = []): string[] {
  let entries: string[];
  try {
    entries = readdirSync(start);
  } catch {
    return found;
  }
  for (const entry of entries) {
    if (entry === 'node_modules' || entry === 'dist' || entry.startsWith('.')) continue;
    const full = join(start, entry);
    if (entry === 'workload.yaml' || entry.endsWith('.workload.yaml')) found.push(full);
    else if (depth > 0 && statSync(full, { throwIfNoEntry: false })?.isDirectory()) findDown(full, depth - 1, found);
  }
  return found;
}

const isFileArg = (arg: string): boolean =>
  /\.ya?ml$/.test(arg) || ((arg.includes('/') || isAbsolute(arg)) && existsSync(arg));

/** Pick the workload for a command, and return the arguments that remain. */
function pick(args: string[]): { workload: Workload; rest: string[] } {
  const first = args[0];
  if (first !== undefined && isFileArg(first)) return { workload: loadWorkload(resolve(first)), rest: args.slice(1) };
  const local = process.env.WRK_FILE || findUp(process.cwd());
  if (first !== undefined) {
    for (const file of new Set([...(local ? [local] : []), ...knownWorkloadFiles()])) {
      try {
        const workload = loadWorkload(file);
        if (workload.name === first) return { workload, rest: args.slice(1) };
      } catch {
        /* a broken known file must not block the others */
      }
    }
  }
  if (local) return { workload: loadWorkload(local), rest: args };
  const known = knownWorkloadFiles();
  if (known.length === 1) return { workload: loadWorkload(known[0]), rest: args };
  throw new UsageError(
    'no workload: pass a workload file, run inside a directory that has a workload.yaml, or name a known workload (`wrk ls`)',
  );
}

function report(results: RoleResult[]): number {
  for (const r of results) console.log(`  ${r.role.padEnd(18)} ${r.action}${r.detail ? ` — ${r.detail}` : ''}`);
  return results.every((r) => r.ok) ? 0 : 1;
}

function which(cmd: string): string | null {
  if (cmd.includes('/')) return existsSync(cmd) ? resolve(cmd) : null;
  for (const dir of (process.env.PATH ?? '').split(':')) {
    if (!dir) continue;
    const full = join(dir, cmd);
    try {
      accessSync(full, constants.X_OK);
      if (statSync(full).isFile()) return full;
    } catch {
      /* next */
    }
  }
  return null;
}

/** Become the role's real command (the pane's process), or run it and pass its status on. */
function launch(workload: Workload, roleId: string): never {
  const role = findRoles(workload, [roleId])[0];
  return become(launchArgv(workload, role), workload.root, `role ${role.id}`);
}

/** The pane of a skill: read the values the starter put in the environment, then become Claude. */
async function launchSkill(id: string): Promise<never> {
  const skill = loadSkill(id);
  let given: unknown = {};
  try {
    given = JSON.parse(process.env.SOLWRK_SKILL_VALUES || '{}');
  } catch {
    throw new SkillError('SOLWRK_SKILL_VALUES is not JSON');
  }
  const dir = newWorkloadDir();
  if (skill.dir === 'workloads') mkdirSync(dir, { recursive: true });
  const { argv, cwd } = await skillLaunch(skill, skillValues(skill, [given], true), dir);
  return become(argv, cwd, `skill ${skill.id}`);
}

/** Split `key=value` arguments. */
function pairs(args: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const arg of args) {
    const at = arg.indexOf('=');
    if (at < 1) throw new UsageError(`"${arg}" is not key=value`);
    out[arg.slice(0, at)] = arg.slice(at + 1);
  }
  return out;
}

function become(argv: string[], cwd: string, what: string): never {
  const bin = which(argv[0]);
  if (!bin) {
    console.error(`wrk launch: "${argv[0]}" is not on PATH, so ${what} cannot start.`);
    process.exit(127);
  }
  process.chdir(cwd);
  const env = { ...process.env };
  // A pane must not look like it is nested inside the session that happened to run `wrk up`.
  delete env.CLAUDECODE;
  delete env.CLAUDE_CODE_ENTRYPOINT;
  const execve = (process as unknown as { execve?: (file: string, args: string[], env: NodeJS.ProcessEnv) => never }).execve;
  if (typeof execve === 'function' && !process.env.SOLWRK_NO_EXECVE) {
    try {
      execve.call(process, bin, argv, env);
    } catch {
      /* fall through to spawn */
    }
  }
  const res = spawnSync(bin, argv.slice(1), { stdio: 'inherit', env });
  process.exit(res.status ?? 1);
}

async function status(workload: Workload): Promise<number> {
  console.log(`workload ${workload.name}  (${workload.file})`);
  if (workload.board) {
    const fold = foldFile(workload.board.file);
    console.log(`\nboard ${workload.board.rel}: ${fold.rows.length} task(s)` +
      (fold.malformed ? `, ${fold.malformed} malformed row(s) skipped` : ''));
    if (fold.rows.length > 0) console.log(formatTable(fold.rows, workload.board.columns));
  }
  console.log(`\nroles (tmux socket "${tmuxSocket()}"):`);
  for (const s of await roleStates(workload)) {
    console.log(`  ${s.role.id.padEnd(18)} ${s.runtime.padEnd(8)} ${s.role.kind}${s.role.kind === 'claude' ? `  --name ${s.role.name}` : ''}`);
  }
  return 0;
}

function needBoard(workload: Workload): NonNullable<Workload['board']> {
  if (!workload.board) throw new UsageError(`workload ${workload.name} declares no board`);
  return workload.board;
}

async function main(argv: string[]): Promise<number> {
  const [cmd, ...args] = argv;
  switch (cmd) {
    case undefined: case 'help': case '-h': case '--help':
      console.log(HELP);
      return 0;
    case 'ls': {
      const files = new Set([...findDown(process.cwd()), ...knownWorkloadFiles()]);
      if (files.size === 0) console.log('no workload files here and none known yet');
      for (const file of files) {
        try {
          const w = loadWorkload(file);
          const states = await roleStates(w);
          const upCount = states.filter((s) => s.runtime === 'up').length;
          console.log(`${w.name.padEnd(16)} ${String(upCount).padStart(2)}/${states.length} up   ${file}`);
        } catch (err) {
          console.log(`${'(invalid)'.padEnd(16)}            ${file}\n    ${(err as Error).message}`);
        }
      }
      return 0;
    }
    case 'up': {
      const { workload, rest } = pick(args);
      const roles = rest.length ? findRoles(workload, rest) : workload.roles.filter((r) => r.defaultUp);
      rememberWorkloadFile(workload.file);
      console.log(`workload ${workload.name}:`);
      const code = report(await up(workload, roles));
      console.log(`attach: wrk attach ${workload.name} <role>   ·   cockpit: run.sh in the solwrk folder`);
      return code;
    }
    case 'down': {
      const { workload, rest } = pick(args);
      console.log(`workload ${workload.name}:`);
      return report(await down(workload, rest.length ? findRoles(workload, rest) : workload.roles));
    }
    case 'restart': {
      const { workload, rest } = pick(args);
      if (rest.length === 0) throw new UsageError('restart needs at least one role');
      console.log(`workload ${workload.name}:`);
      return report(await restart(workload, findRoles(workload, rest)));
    }
    case 'attach': {
      const { workload, rest } = pick(args);
      if (rest.length !== 1) throw new UsageError('attach needs exactly one role');
      const role = findRoles(workload, rest)[0];
      const state = (await roleStates(workload)).find((s) => s.role.id === role.id)!;
      if (state.runtime === 'missing') {
        console.error(`wrk: ${role.id} is not running. Start it: wrk up ${workload.name} ${role.id}`);
        return 1;
      }
      const res = spawnSync('tmux', ['-L', tmuxSocket(), '-f', tmuxConfFile(), 'attach-session', '-t', `=${state.session}`], { stdio: 'inherit' });
      return res.status ?? 1;
    }
    case 'status':
      return status(pick(args).workload);
    case 'check': {
      const { workload } = pick(args);
      console.log(`ok: ${workload.file}\n  name ${workload.name}, root ${workload.root}`);
      for (const r of workload.roles) {
        console.log(`  ${r.id.padEnd(18)} ${r.kind.padEnd(6)} ${r.kind === 'claude' ? `--name ${r.name} [${r.tools.join(' ')}]` : r.command ?? '(login shell)'}${r.defaultUp ? '' : '  (not in the default set)'}`);
      }
      return 0;
    }
    case 'forget': {
      const { workload } = pick(args);
      const was = !hiddenWorkloadFiles().includes(workload.file);
      hideWorkloadFile(workload.file); // also keeps a file that a settings file names off the menu
      console.log(was ? `forgot ${workload.file}` : 'was not on the menu');
      return 0;
    }
    case 'task': {
      const [id, ...pairs] = args;
      if (!id || id.includes('=')) throw new UsageError('usage: wrk task ID key=value …');
      const workload = pick([]).workload;
      const board = needBoard(workload);
      const row = rowFromPairs(id, pairs);
      const { errors, warnings } = checkRow(row, board);
      for (const w of warnings) console.error(`wrk task: warning: ${w}`);
      if (errors.length > 0) {
        for (const e of errors) console.error(`wrk task: ${e}`);
        return 2;
      }
      appendRow(board.file, row);
      return 0;
    }
    case 'next': {
      const workload = pick([]).workload;
      const board = needBoard(workload);
      const row = nextTask(foldFile(board.file).rows, board.frontField, args[0] ?? '');
      if (row) console.log([row.id, row[board.frontField] ?? '-', row.title ?? ''].join('\t'));
      return 0;
    }
    case 'fold': {
      const workload = pick([]).workload;
      console.log(JSON.stringify(foldFile(needBoard(workload).file).rows, null, 2));
      return 0;
    }
    case 'add': {
      if (args.length !== 1) throw new UsageError('usage: wrk add WORKLOAD_FILE');
      const workload = loadWorkload(resolve(args[0]));
      rememberWorkloadFile(workload.file);
      console.log(`added ${workload.name}  (${workload.file})\nIt is in the cockpit's menu now. Start it: wrk up ${workload.name}`);
      return 0;
    }
    case 'skill': {
      const [id, ...rest] = args;
      if (id === undefined) {
        const ids = listSkillIds();
        if (ids.length === 0) console.log('no skills yet');
        for (const one of ids) {
          try {
            const s = loadSkill(one);
            console.log(`${one.padEnd(18)} ${s.description}`);
            for (const p of s.params) console.log(`    ${p.key}=${String(p.default)}`.padEnd(34) + ` ${p.type}${p.options ? ` (${p.options.join(' | ')})` : ''}  ${p.label}`);
          } catch (err) {
            console.log(`${one.padEnd(18)} (invalid) ${(err as Error).message}`);
          }
        }
        return 0;
      }
      const skill = loadSkill(id);
      if (rest.length === 1 && rest[0] === '--stop') {
        const res = await skillDown(skill);
        console.log(`skill ${skill.id}: ${res.action}${res.detail ? ` — ${res.detail}` : ''}`);
        return res.ok ? 0 : 1;
      }
      const values = skillValues(skill, [savedSkillValues(skill.id)], false);
      const res = await skillUp(skill, skillValues(skill, [values, pairs(rest)], true), newWorkloadDir());
      console.log(`skill ${skill.id}: ${res.action}${res.detail ? ` — ${res.detail}` : ''}`);
      if (res.ok) console.log(`attach: tmux -L ${tmuxSocket()} attach -t ${skillSession(skill.id)}   ·   or open it in the cockpit (Skills)`);
      return res.ok ? 0 : 1;
    }
    case 'skill-launch': {
      if (args.length !== 1) throw new UsageError('usage: wrk skill-launch NAME');
      return launchSkill(args[0]);
    }
    case 'launch': {
      if (args.length !== 2) throw new UsageError('usage: wrk launch WORKLOAD_FILE ROLE');
      return launch(loadWorkload(args[0]), args[1]);
    }
    default:
      throw new UsageError(`unknown command "${cmd}" (try: wrk help)`);
  }
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (err: unknown) => {
    const known = err instanceof UsageError || err instanceof SpecError || err instanceof SkillError || (err instanceof Error && /is not a role of/.test(err.message));
    console.error(`wrk: ${known ? (err as Error).message : (err as Error).stack ?? err}`);
    process.exit(known ? 2 : 1);
  },
);
