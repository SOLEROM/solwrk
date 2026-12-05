#!/usr/bin/env node
// wrk — the solWrk runner. Reads one workload.yaml and keeps its team of terminals in tmux.
import { spawnSync } from 'node:child_process';
import { accessSync, constants, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { ACTIVITY_ENV, activityFile, activityLine } from '../../shared/src/activity.js';
import { appendRow, checkRow, formatTable, nextTask, rowFromPairs } from '../../shared/src/board.js';
import { readBoard } from '../../shared/src/boardops.js';
import { readEvents, unread } from '../../shared/src/events.js';
import { boardLock, LockError, withLock } from '../../shared/src/lock.js';
import { hiddenWorkloadFiles, hideWorkloadFile, knownWorkloadFiles, rememberWorkloadFile } from '../../shared/src/known.js';
import { outputLogFile, outputLogRoot, sizeText } from '../../shared/src/outputlog.js';
import { ensureDir, tmuxConfFile, tmuxSocket } from '../../shared/src/paths.js';
import { uptimeNote } from '../../shared/src/runstate.js';
import { listSkillIds, loadSkill, savedSkillValues, SkillError, skillLaunch, skillSession, skillValues } from '../../shared/src/skills.js';
import { loadSettings } from '../../shared/src/appconfig.js';
import { chooseModel, LOCAL_UNSET, ModelError } from '../../shared/src/models.js';
import { launchArgv, loadWorkload, SpecError, type RoleSpec, type Workload } from '../../shared/src/spec.js';
import { teamTargets } from '../../shared/src/team.js';
import { newWorkloadDir } from '../../backend/src/config.js';
import { loopLine } from '../../shared/src/loop.js';
import { loopStatus, runLoop } from './loop.js';
import { skillDown, skillUp } from './skillops.js';
import { roleFailed } from './failed.js';
import { deleteLogs, down, findRoles, logStates, restart, roleStates, up, type RoleResult } from './ops.js';
import { claim, complete, decide, dispatchLine, fail, initBoard, needFenced, Refusal, showEvents, taskOp, whoAmI, type Done } from './fenced.js';
import { reconcile, reconcileLine } from './reconcile.js';

const HELP = `wrk — run a standing team of agents and shells from one workload.yaml

  wrk ls                               workload files under this directory, and known ones
  wrk up      [workload] [roles…]      start missing roles (the default set if none named)
  wrk down    [workload] [roles…]      stop the named roles, or the whole workload
  wrk restart [workload] roles…        respawn roles in place
  wrk up|restart|down [workload] --all the whole team: start every role that is not running,
                                       respawn or stop every role that has a session
  wrk attach  [workload] role          attach this terminal to a role (detach: Ctrl-b d)
  wrk status  [workload]               the folded board, and each role: up / exited / missing
  wrk task ID key=value …              append a row to the board ledger
  wrk next [front]                     the top open, dependency-clear task
  wrk fold                             the folded board as JSON
  wrk task|next|fold --workload W …    the same on workload W (a file or a name), from any folder

 on a fenced board (board.fenced: true in the workload file):
  wrk board init                       fence the ledger (wrk up does it for a fresh board)
  wrk claim TASK --for ROLE [--why T]  give a task to a role that is up; prints the attempt and what to send
  wrk claim --next [FRONT] --for ROLE  the same for the top open task that can be claimed
  wrk complete TASK --attempt N [--result PATH]    the owner: the task is done
  wrk fail TASK --attempt N --error TYPE [--detail T]   the owner: it cannot be done
  wrk release|cancel|reopen TASK --why T [--attempt N]  take a claim back / drop a task / open it again
  wrk events [--all] [--ack ID …]      what you must hear about and have not acknowledged
  wrk reconcile [workload] [--watch]   the recovery pass; --watch repeats it (the recon role)
  wrk status [workload] --json         board, roles and unread events as JSON
  wrk restart … --expect-instance ID   only if the role still runs as that instance
  claim, complete, fail, release, cancel, reopen and events take --workload W like task.

 a workload with a loop: block (it runs with nobody at the terminals):
  wrk loop [workload]                  start the team and give the loop role one more turn while the goal is
                                       not reached and the team is idle; ends 0 (reached) or 1 (not reached)

  wrk logs    [workload] [roles…]      the output logs of the roles: file, size, written now or not
  wrk logs    [workload] --delete [roles…]   delete those logs (all of the workload if no role is named)
  wrk check   [workload]               validate a workload file and print what it expands to
  wrk forget  [workload]               take a workload off the menu (the file stays)
  wrk add     FILE                     put a workload file on the menu without starting it
  wrk skill                            the skills in the solWrk folder
  wrk skill NAME [key=value …]         spin a skill: one Claude session in tmux (see skills/)
  wrk skill NAME --stop                end that session

[workload] is a path to a workload file or the name of a known workload. Without it, wrk
uses $WRK_FILE (set inside every pane) or the workload.yaml found from this directory up.
task, next and fold take it as --workload W (or --workload=W) only, anywhere after the command.`;

class UsageError extends Error {}

/** The exit status of a board command that was refused: nothing was written. */
const REFUSED = 3;

/**
 * Take options out of the arguments: `flags` stand alone, `values` take the next argument
 * (or `--name=value`). What remains is positional.
 */
function options(args: string[], flags: string[], values: string[]): { flag: Set<string>; value: Map<string, string>; rest: string[] } {
  const flag = new Set<string>();
  const value = new Map<string, string>();
  const rest: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    const eq = arg.startsWith('--') ? arg.indexOf('=') : -1;
    const name = eq > 0 ? arg.slice(0, eq) : arg;
    if (flags.includes(arg)) flag.add(arg);
    else if (values.includes(name)) {
      const v = eq > 0 ? arg.slice(eq + 1) : args[++i];
      if (v === undefined || v === '') throw new UsageError(`${name} needs a value`);
      value.set(name, v);
    } else if (arg.startsWith('--')) throw new UsageError(`unknown option "${arg}"`);
    else rest.push(arg);
  }
  return { flag, value, rest };
}

const attemptArg = (text: string | undefined): number | undefined => {
  if (text === undefined) return undefined;
  if (!/^[1-9]\d*$/.test(text)) throw new UsageError('--attempt takes a whole number above zero');
  return Number(text);
};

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

const localFile = (): string | null => process.env.WRK_FILE || findUp(process.cwd());

/** The workload that `arg` names: a workload file, or a name looked up locally and in the known list. */
function named(arg: string, local: string | null): Workload | null {
  if (isFileArg(arg)) return loadWorkload(resolve(arg));
  for (const file of new Set([...(local ? [local] : []), ...knownWorkloadFiles()])) {
    try {
      const workload = loadWorkload(file);
      if (workload.name === arg) return workload;
    } catch {
      /* a broken known file must not block the others */
    }
  }
  return null;
}

/** Pick the workload for a command, and return the arguments that remain. */
function pick(args: string[]): { workload: Workload; rest: string[] } {
  const local = localFile();
  const first = args[0] === undefined ? null : named(args[0], local);
  if (first) return { workload: first, rest: args.slice(1) };
  if (local) return { workload: loadWorkload(local), rest: args };
  const known = knownWorkloadFiles();
  if (known.length === 1) return { workload: loadWorkload(known[0]), rest: args };
  throw new UsageError(
    'no workload: pass a workload file, run inside a directory that has a workload.yaml, or name a known workload (`wrk ls`)',
  );
}

/**
 * The workload of a board command (task, next, fold), and the arguments that remain. These
 * commands have no positional [workload]: `--workload W` or `--workload=W`, anywhere among
 * the arguments, names it as [workload] does elsewhere and wins over $WRK_FILE and the folder.
 */
function pickBoard(args: string[]): { workload: Workload; rest: string[] } {
  const rest: string[] = [];
  let target: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg !== '--workload' && !arg.startsWith('--workload=')) rest.push(arg);
    else if ((target = arg === '--workload' ? args[++i] : arg.slice('--workload='.length)) === undefined || target === '') {
      throw new UsageError('--workload needs a value: a workload file or the name of a known workload');
    }
  }
  if (target === undefined) return { workload: pick([]).workload, rest };
  const workload = named(target, localFile());
  if (!workload) throw new UsageError(`no workload "${target}": --workload takes a workload file or the name of a known workload (\`wrk ls\`)`);
  return { workload, rest };
}

function report(results: RoleResult[]): number {
  for (const r of results) console.log(`  ${r.role.padEnd(18)} ${r.action}${r.detail ? ` — ${r.detail}` : ''}`);
  return results.every((r) => r.ok) ? 0 : 1;
}

/** Take `--all` and `--json` out of the arguments of up, down and restart. A role id never begins with "-". */
function lifeFlags(args: string[]): { all: boolean; json: boolean; args: string[] } {
  const flags = ['--all', '--json'];
  return { all: args.includes('--all'), json: args.includes('--json'), args: args.filter((a) => !flags.includes(a)) };
}

/** The roles `--all` means for this verb: those the action would change (see teamTargets). */
async function teamRoles(verb: 'up' | 'down' | 'restart', workload: Workload, named: string[]): Promise<RoleSpec[]> {
  if (named.length > 0) throw new UsageError(`${verb} takes --all or role names, not both`);
  return teamTargets(verb, (await roleStates(workload)).map((s) => ({ id: s.role.id, runtime: s.runtime, role: s.role }))).map((s) => s.role);
}

/**
 * Run a lifecycle operation and report it. With `--json` (the cockpit's team-wide actions)
 * the roles are done one at a time and each result is printed as it is known: first
 * `{"total":N}`, then one JSON line per role.
 */
async function life(op: (workload: Workload, roles: RoleSpec[]) => Promise<RoleResult[]>, workload: Workload, roles: RoleSpec[], json: boolean, none: string): Promise<number> {
  if (!json) {
    console.log(`workload ${workload.name}:`);
    if (roles.length === 0 && none) console.log(`  ${none}`);
    const code = report(await op(workload, roles));
    const line = await settle(workload);
    if (line) console.log(line);
    return code;
  }
  console.log(JSON.stringify({ total: roles.length }));
  let code = 0;
  for (const role of roles) {
    const [result] = await op(workload, [role]);
    console.log(JSON.stringify(result));
    if (!result.ok) code = 1;
  }
  await settle(workload); // once per operation, and silent: the lines above are the whole answer
  return code;
}

/** After a lifecycle operation on a fenced workload: one reconcile pass. It never fails the operation. */
async function settle(workload: Workload): Promise<string> {
  if (!workload.board?.fenced) return '';
  try {
    return reconcileLine(workload.name, await reconcile(workload));
  } catch (err) {
    return `reconcile ${workload.name}: not done (${(err as Error).message})`;
  }
}

/** Before the roles of a fenced workload start: its ledger is fenced, or the start is refused. */
async function fenceFirst(workload: Workload): Promise<void> {
  if (!workload.board?.fenced) return;
  if (await initBoard(workload.board) === 'initialized') console.error(`board ${workload.board.rel}: fenced (init row written)`);
}

/** The roles of a fenced workload need a pane that runs `wrk reconcile --watch`. */
const hasWatcher = (workload: Workload): boolean => workload.roles.some((r) => r.kind === 'shell' && /\bwrk\s+reconcile\b.*--watch/.test(r.command ?? ''));
/** True when a shell role of the workload runs `wrk loop`: the loop then starts with the team. */
const hasLoopRole = (workload: Workload): boolean => workload.roles.some((r) => r.kind === 'shell' && /\bwrk\s+loop\b/.test(r.command ?? ''));
/** The `loop:` block in one line, for `wrk check`. */
function loopSummary(workload: Workload): string {
  const loop = workload.loop!;
  const goal = [workload.board ? 'no task open or claimed' : '', loop.until ? `\`${loop.until}\` exits 0` : ''].filter(Boolean).join(' and ');
  return `loop: role ${loop.role}, until ${goal}; at most ${loop.maxIterations} iterations, ${loop.maxMinutes} min; ${loop.freshContext ? 'fresh context each iteration' : 'one session'}; on_done ${loop.onDone}`;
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
  if (role.kind !== 'claude') return become(launchArgv(workload, role), workload.root, `role ${role.id}`);
  let choice;
  try {
    choice = chooseModel(workload.modelSource, role.model, loadSettings());
  } catch (err) {
    if (!(err instanceof ModelError)) throw err;
    console.error(`wrk launch: role ${role.id} ${err.message}.`);
    process.exit(2);
  }
  prepareActivity(workload, role.id);
  // A local model: Claude Code is pointed at the local server through its environment, and
  // nothing inherited may point it elsewhere.
  if (choice.source === 'local') for (const key of LOCAL_UNSET) delete process.env[key];
  Object.assign(process.env, choice.env);
  return become(launchArgv(workload, role, process.env, choice.model), workload.root, `role ${role.id}`);
}

/**
 * Hooks on: start the role's activity file afresh and tell the hook script where it is.
 * Hooks off: remove a file left by an earlier launch, so that nobody reads a stale state.
 * A failure here must not keep the role from starting: activity then stays output-based.
 */
function prepareActivity(workload: Workload, roleId: string): void {
  const file = activityFile(workload.name, roleId);
  delete process.env[ACTIVITY_ENV];
  try {
    if (!workload.activityHooks) return rmSync(file, { force: true });
    ensureDir(dirname(file));
    writeFileSync(file, activityLine('start', Date.now(), process.env.WRK_INSTANCE), { mode: 0o600 });
    process.env[ACTIVITY_ENV] = file;
  } catch (err) {
    console.error(`wrk launch: activity hooks are off for ${roleId}: ${(err as Error).message}`);
  }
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

async function status(workload: Workload, json = false): Promise<number> {
  const who = whoAmI(workload);
  const fold = workload.board ? readBoard(workload.board.file) : null;
  const states = await roleStates(workload);
  if (json) {
    const events = workload.board ? unread(readEvents(workload.board.file)) : [];
    const fronts = fold ? [...new Set(fold.rows.map((r) => r[workload.board!.frontField]).filter((f): f is string => typeof f === 'string' && f !== ''))] : [];
    console.log(JSON.stringify({
      workload: workload.name, file: workload.file,
      board: fold && workload.board ? {
        file: workload.board.rel, fenced: fold.fenced, tasks: fold.rows, malformed: fold.malformed, skipped: fold.skipped, ignored: fold.ignored,
        next: Object.fromEntries([['', nextTask(fold.rows, workload.board.frontField)?.id ?? null], ...fronts.map((f) => [f, nextTask(fold.rows, workload.board!.frontField, f)?.id ?? null])]),
      } : null,
      roles: states.map((s) => ({ id: s.role.id, name: s.role.name, kind: s.role.kind, front: s.role.front, runtime: s.runtime, instance: s.instance })),
      loop: ((l) => (l ? { ...l.record, alive: l.alive } : null))(loopStatus(workload)),
      events: { unread: events.length, list: events },
    }, null, 2));
    return 0;
  }
  console.log(`workload ${workload.name}  (${workload.file})`);
  if (workload.board && fold) {
    console.log(`\nboard ${workload.board.rel}: ${fold.rows.length} task(s)` +
      (fold.fenced ? ', fenced' : '') +
      (fold.malformed ? `, ${fold.malformed} malformed row(s) skipped` : '') +
      (fold.ignored.length ? `, ${fold.ignored.length} row(s) ignored` : ''));
    const columns = fold.fenced && !workload.board.columns.includes('attempt') ? [...workload.board.columns, 'attempt'] : workload.board.columns;
    if (fold.rows.length > 0) console.log(formatTable(fold.rows, columns));
    for (const row of fold.ignored.slice(-10)) console.log(`  ignored: line ${row.line}${row.op ? ` (${row.op} ${row.id})` : ` (${row.id})`}: ${row.reason}`);
    if (workload.board.fenced && !fold.fenced) console.log('  the workload file asks for a fenced board, and the ledger is not fenced yet: wrk board init');
    if (!workload.board.fenced && fold.fenced) console.log('  the ledger is fenced, and the workload file does not say `board.fenced: true`: its commands are refused here');
  }
  console.log(`\nroles (tmux socket "${tmuxSocket()}"):`);
  const now = Date.now();
  for (const s of states) {
    const since = uptimeNote(s, now);
    console.log(`  ${s.role.id.padEnd(18)} ${s.runtime.padEnd(8)} ${s.role.kind}${s.role.kind === 'claude' ? `  --name ${s.role.name}` : ''}${since && `  (${since})`}${s.logging ? '  [output logged]' : ''}`);
  }
  const loop = loopStatus(workload);
  if (loop) console.log(`\nloop: ${loopLine(loop.record, loop.alive)}`);
  else if (workload.loop) console.log(`\nloop: not started (wrk loop ${workload.name})`);
  if (fold?.fenced) await note(workload, who);
  return 0;
}

/** After a board command: the caller's unread events. A role's are shown; a person is told how many there are. */
async function note(workload: Workload, who = whoAmI(workload)): Promise<void> {
  if (who.actor !== 'role') {
    const left = workload.board ? unread(readEvents(workload.board.file)).length : 0;
    if (left > 0) console.log(`\n${left} unread event${left === 1 ? '' : 's'}: wrk events${process.env.WRK_FILE ? '' : ` --workload ${workload.name}`}`);
    return;
  }
  const { lines, left } = await showEvents(workload, who);
  if (lines.length === 0) return;
  console.log(`\nevents for you (${lines.length}):`);
  for (const line of lines) console.log(`  ${line}`);
  if (left > 0) console.log(`  ${left} of them stay until you acknowledge: wrk events --ack <id>`);
}

/** Print what a board operation did. */
function said(done: Done, text: string): void {
  console.log(done.kind === 'noop' ? `no change: ${text}` : text);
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
      const flags = lifeFlags(args);
      const { workload, rest } = pick(flags.args);
      const roles = flags.all ? await teamRoles('up', workload, rest) : rest.length ? findRoles(workload, rest) : workload.roles.filter((r) => r.defaultUp);
      rememberWorkloadFile(workload.file);
      await fenceFirst(workload);
      const code = await life(up, workload, roles, flags.json, flags.all ? 'nothing to start: every role is up' : '');
      if (flags.json) return code;
      if (workload.board?.fenced && !hasWatcher(workload)) console.log('note: this fenced workload has no role that runs `wrk reconcile --watch`; a lost wake-up or a dead worker is then only seen at the next wrk up, restart or down.');
      if (workload.outputLog) console.log(`output log: ON. Everything these roles print is kept in ${join(outputLogRoot(), workload.name)} (wrk logs ${workload.name})`);
      console.log(`attach: wrk attach ${workload.name} <role>   ·   cockpit: run.sh in the solwrk folder`);
      return code;
    }
    case 'down': {
      const flags = lifeFlags(args);
      const { workload, rest } = pick(flags.args);
      const roles = flags.all ? await teamRoles('down', workload, rest) : rest.length ? findRoles(workload, rest) : workload.roles;
      return life(down, workload, roles, flags.json, flags.all ? 'nothing to stop: no role has a session' : '');
    }
    case 'restart': {
      const expect = options(args, ['--all', '--json'], ['--expect-instance']);
      const flags = { all: expect.flag.has('--all'), json: expect.flag.has('--json') };
      const { workload, rest } = pick(expect.rest);
      if (rest.length === 0 && !flags.all) throw new UsageError('restart needs at least one role, or --all');
      const roles = flags.all ? await teamRoles('restart', workload, rest) : findRoles(workload, rest);
      const expectInstance = expect.value.get('--expect-instance');
      if (expectInstance !== undefined && roles.length !== 1) throw new UsageError('--expect-instance goes with exactly one role');
      await fenceFirst(workload);
      return life((w, r) => restart(w, r, { expectInstance }), workload, roles, flags.json, flags.all ? 'nothing to restart: no role has a session' : '');
    }
    case 'logs': {
      const { workload, rest } = pick(args);
      const remove = rest.includes('--delete');
      const names = rest.filter((a) => a !== '--delete');
      const unknown = names.find((a) => a.startsWith('-'));
      if (unknown) throw new UsageError(`unknown option "${unknown}" (usage: wrk logs [workload] [--delete] [roles…])`);
      const roles = names.length ? findRoles(workload, names) : workload.roles;
      const limit = workload.outputLog ? `on, at most ${sizeText(workload.outputLog.maxKb * 1024)} per role` : 'off (output_log is not set in the workload file)';
      console.log(`workload ${workload.name}: output log ${limit}`);
      if (remove) return report(await deleteLogs(workload, roles));
      for (const s of (await logStates(workload)).filter((one) => roles.includes(one.role))) {
        const what = s.size === null ? 'no log' : `${sizeText(s.size).padStart(9)}  ${outputLogFile(workload.name, s.role.id)}`;
        console.log(`  ${s.role.id.padEnd(18)} ${what}${s.logging ? '  (being written)' : ''}`);
      }
      return 0;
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
      return status(pick(args.filter((a) => a !== '--json')).workload, args.includes('--json'));
    case 'check': {
      const { workload } = pick(args);
      console.log(`ok: ${workload.file}\n  name ${workload.name}, root ${workload.root}${workload.activityHooks ? ', activity hooks on' : ''}${workload.board?.fenced ? ', fenced board' : ''}${workload.outputLog ? `, output log on (at most ${workload.outputLog.maxKb} kB per role)` : ''}`);
      if (workload.board?.fenced && !hasWatcher(workload)) console.log('  note: no role runs `wrk reconcile --watch` (add: - { id: recon, kind: shell, command: "exec wrk reconcile --watch" })');
      if (workload.loop) {
        console.log(`  ${loopSummary(workload)}`);
        if (!hasLoopRole(workload)) console.log(`  note: no role runs \`wrk loop\`; start it yourself (wrk loop ${workload.name}), or add: - { id: loop, kind: shell, command: "exec wrk loop" }`);
      }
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
      const picked = pickBoard(args);
      const [id, ...pairs] = picked.rest;
      if (!id || id.includes('=')) throw new UsageError('usage: wrk task ID key=value …');
      const workload = picked.workload;
      const board = needBoard(workload);
      const row = rowFromPairs(id, pairs);
      const { errors, warnings } = checkRow(row, board);
      for (const w of warnings) console.error(`wrk task: warning: ${w}`);
      if (errors.length > 0) {
        for (const e of errors) console.error(`wrk task: ${e}`);
        return 2;
      }
      // A ledger that is not fenced yet takes plain rows, also when the file asks for a fenced
      // board: they are its baseline once `wrk up` or `wrk board init` fences it.
      if (board.fenced && readBoard(board.file).fenced) {
        await taskOp(workload, row, whoAmI(workload));
        return 0;
      }
      // Under the board's lock, so that the check and the append are one step.
      await withLock(boardLock(board.file), () => {
        if (readBoard(board.file).fenced) throw new Refusal('this ledger is fenced, and the workload file does not say `board.fenced: true`', 'add it to the workload file; a plain row would be ignored');
        appendRow(board.file, row);
      });
      return 0;
    }
    case 'next': {
      const { workload, rest } = pickBoard(args);
      const board = needBoard(workload);
      const row = nextTask(readBoard(board.file).rows, board.frontField, rest[0] ?? '');
      if (row) console.log([row.id, row[board.frontField] ?? '-', row.title ?? ''].join('\t'));
      return 0;
    }
    case 'fold': {
      const { workload } = pickBoard(args);
      console.log(JSON.stringify(readBoard(needBoard(workload).file).rows, null, 2));
      return 0;
    }
    case 'board': {
      const { workload, rest } = pickBoard(args);
      if (rest.length !== 1 || rest[0] !== 'init') throw new UsageError('usage: wrk board init');
      const res = await initBoard(needFenced(workload));
      console.log(res === 'already' ? `board ${workload.board!.rel}: fenced already` : `board ${workload.board!.rel}: fenced. Restart roles that were up, so that their prompts match: wrk restart ${workload.name} --all`);
      return 0;
    }
    case 'claim': {
      const picked = pickBoard(args);
      const o = options(picked.rest, ['--next', '--json'], ['--for', '--why']);
      const next = o.flag.has('--next');
      const target = o.value.get('--for');
      if (target === undefined || (next ? o.rest.length > 1 : o.rest.length !== 1)) throw new UsageError('usage: wrk claim TASK --for ROLE [--why TEXT]   or   wrk claim --next [FRONT] --for ROLE');
      const workload = picked.workload;
      // `--for other-workload:role` names a role of another workload on the same board.
      const at = target.indexOf(':');
      const ownerWorkload = at > 0 ? named(target.slice(0, at), localFile()) : workload;
      if (!ownerWorkload) throw new UsageError(`no workload "${target.slice(0, at)}" (--for takes ROLE or WORKLOAD:ROLE)`);
      const done = await claim(workload, {
        ...(next ? (o.rest[0] !== undefined ? { front: o.rest[0] } : {}) : { task: o.rest[0] }),
        ownerWorkload, ownerRef: at > 0 ? target.slice(at + 1) : target, ...(o.value.has('--why') ? { why: o.value.get('--why') } : {}),
      }, whoAmI(workload));
      const task = done.fold.rows.find((r) => r.id === done.row.id)!;
      if (o.flag.has('--json')) {
        console.log(JSON.stringify({ task: task.id, attempt: task.attempt, owner: task.owner, changed: done.kind === 'applied', dispatch: dispatchLine(task) }));
        return 0;
      }
      said(done, `claimed ${task.id} attempt ${String(task.attempt)} for ${String(task.owner)}`);
      console.log(`send: ${dispatchLine(task)}`);
      await note(workload);
      return 0;
    }
    case 'complete': case 'fail': {
      const picked = pickBoard(args);
      const o = options(picked.rest, [], ['--attempt', '--result', '--error', '--detail']);
      if (o.rest.length !== 1) throw new UsageError(cmd === 'complete' ? 'usage: wrk complete TASK --attempt N [--result PATH]' : 'usage: wrk fail TASK --attempt N --error TYPE [--detail TEXT]');
      const who = whoAmI(picked.workload);
      const attempt = attemptArg(o.value.get('--attempt'));
      if (cmd === 'fail' && !o.value.has('--error')) throw new UsageError('wrk fail needs --error TYPE (a short word: blocked, missing_input, …)');
      const done = cmd === 'complete'
        ? await complete(picked.workload, o.rest[0], attempt, o.value.get('--result'), who)
        : await fail(picked.workload, o.rest[0], attempt, o.value.get('--error')!, o.value.get('--detail'), who);
      const task = done.fold.rows.find((r) => r.id === done.row.id)!;
      said(done, `recorded: ${task.id} attempt ${String(attempt)} is ${String(task.status)}${task.result ? ` @ ${String(task.result)}` : ''}`);
      return 0;
    }
    case 'release': case 'cancel': case 'reopen': {
      const picked = pickBoard(args);
      const o = options(picked.rest, [], ['--attempt', '--why']);
      if (o.rest.length !== 1) throw new UsageError(`usage: wrk ${cmd} TASK --why TEXT [--attempt N]`);
      const done = await decide(picked.workload, cmd, o.rest[0], attemptArg(o.value.get('--attempt')), o.value.get('--why') ?? '', whoAmI(picked.workload));
      const task = done.fold.rows.find((r) => r.id === done.row.id)!;
      said(done, `${task.id} is ${String(task.status)}`);
      return 0;
    }
    case 'events': {
      const picked = pickBoard(args);
      // `--ack` takes every id that follows it, up to the next option.
      const ack: string[] = [];
      const rest: string[] = [];
      let acking = false;
      for (const arg of picked.rest) {
        if (arg === '--ack') acking = true;
        else if (arg.startsWith('--')) { acking = false; rest.push(arg); }
        else if (acking) ack.push(arg);
        else rest.push(arg);
      }
      const o = options(rest, ['--all', '--unread', '--operator'], []);
      if (o.rest.length > 0) throw new UsageError('usage: wrk events [--all] [--ack ID …]');
      if (picked.rest.includes('--ack') && ack.length === 0) throw new UsageError('--ack needs at least one event id');
      needBoard(picked.workload);
      // `--operator`: a person's view from inside a role's pane.
      const who = o.flag.has('--operator') ? whoAmI(picked.workload, {}) : whoAmI(picked.workload);
      const { lines, left } = await showEvents(picked.workload, who, { all: o.flag.has('--all'), ack });
      if (ack.length > 0) console.log(`acknowledged: ${ack.join(' ')}`);
      if (lines.length === 0) console.log(o.flag.has('--all') ? 'no events' : 'no unread events');
      for (const line of lines) console.log(line);
      if (left > 0 && who.actor === 'role' && !o.flag.has('--all')) console.log(`${left} of them stay until you have acted and acknowledge: wrk events --ack <id>`);
      return 0;
    }
    case 'reconcile': {
      const o = options(args, ['--watch'], ['--interval', '--after']);
      const { workload, rest } = pick(o.rest);
      if (rest.length > 0) throw new UsageError('usage: wrk reconcile [workload] [--watch] [--interval SECONDS]');
      const seconds = (name: string, fallback: number): number => {
        const text = o.value.get(name);
        if (text === undefined) return fallback;
        if (!/^\d+(\.\d+)?$/.test(text)) throw new UsageError(`${name} takes a number of seconds`);
        return Number(text);
      };
      const wait = (s: number): Promise<void> => new Promise((r) => setTimeout(r, s * 1000));
      await wait(seconds('--after', 0));
      if (!o.flag.has('--watch')) {
        const line = reconcileLine(workload.name, await reconcile(workload));
        console.log(line || `reconcile ${workload.name}: ${workload.board?.fenced ? 'nothing to do' : 'the board is not fenced'}`);
        return 0;
      }
      const every = Math.max(1, seconds('--interval', 60));
      console.log(`reconcile ${workload.name}: watching, one pass every ${every} s (Ctrl-C ends it)`);
      for (;;) {
        try { // a pass that fails (a workload file being edited, a busy lock) is tried again at the next turn
          const line = reconcileLine(workload.name, await reconcile(loadWorkload(workload.file)));
          if (line) console.log(`${new Date().toISOString().slice(11, 19)} ${line}`);
        } catch (err) {
          console.log(`${new Date().toISOString().slice(11, 19)} reconcile ${workload.name}: pass failed (${(err as Error).message})`);
        }
        await wait(every);
      }
    }
    case 'loop': {
      const o = options(args, [], ['--interval', '--quiet', '--settle']);
      const { workload, rest } = pick(o.rest);
      if (rest.length > 0) throw new UsageError('usage: wrk loop [workload]');
      if (!workload.loop) throw new UsageError(`workload ${workload.name} declares no loop: add a \`loop:\` block to ${workload.file} (help: The workload file, "loop")`);
      const seconds = (name: string): number | undefined => {
        const text = o.value.get(name);
        if (text === undefined) return undefined;
        if (!/^\d+(\.\d+)?$/.test(text)) throw new UsageError(`${name} takes a number of seconds`);
        return Number(text);
      };
      const interval = seconds('--interval');
      rememberWorkloadFile(workload.file);
      await fenceFirst(workload);
      return runLoop(workload, { intervalS: interval === undefined ? undefined : Math.max(0.1, interval), quietS: seconds('--quiet'), settleS: seconds('--settle') });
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
    case 'role-failed': // the StopFailure hook of a role; never fails and never prints (see failed.ts)
      await roleFailed(args[0]).catch(() => undefined);
      return 0;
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
    if (err instanceof Refusal) {
      console.error(`wrk: refused: ${err.message}${err.next ? `\n  next: ${err.next}` : ''}`);
      process.exit(REFUSED);
    }
    const known = err instanceof UsageError || err instanceof SpecError || err instanceof SkillError || err instanceof LockError || (err instanceof Error && /is not a role of/.test(err.message));
    console.error(`wrk: ${known ? (err as Error).message : (err as Error).stack ?? err}`);
    process.exit(known ? 2 : 1);
  },
);
