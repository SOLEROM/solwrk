// Starting and stopping the tmux session of a skill. One session per skill, named
// `skill-<id>` on solWrk's own socket; the cockpit lists it under "Other terminals".
import { mkdirSync } from 'node:fs';
import { binDir, cliEntry } from '../../shared/src/paths.js';
import type { SkillValues } from '../../shared/src/protocol.js';
import { skillSession, type Skill } from '../../shared/src/skills.js';
import { applyServerOptions, listPanes, runtimeOf, tmux } from '../../shared/src/tmux.js';

export interface SkillResult { action: string; ok: boolean; detail?: string }

/** Start the skill's session, or start its program again if it had exited. A running one is left alone. */
export async function skillUp(skill: Skill, values: SkillValues, workloadsDir: string): Promise<SkillResult> {
  await applyServerOptions();
  const session = skillSession(skill.id);
  const pane = (await listPanes()).find((p) => p.session === session);
  const state = runtimeOf(pane);
  if (state === 'up') return { action: 'already running', ok: true, detail: 'the values of this call were not applied; stop it first to start again' };
  if (skill.dir === 'workloads') mkdirSync(workloadsDir, { recursive: true });
  const path = [binDir(), ...(process.env.PATH ?? '').split(':').filter((p) => p && p !== binDir())].join(':');
  // The pane runs `wrk skill-launch`, which builds the real command. The values travel in
  // the environment, so neither they nor the prompt pass through tmux's command line.
  const env = { PATH: path, WRK_BIN: binDir(), SOLWRK_SKILL_VALUES: JSON.stringify(values) };
  const run = [...Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`]), process.execPath, cliEntry(), 'skill-launch', skill.id];
  const cwd = skill.dir === 'workloads' ? workloadsDir : '/';
  const res = state === 'exited'
    ? await tmux(['respawn-pane', '-k', '-t', `=${session}:`, '-c', cwd, ...run])
    : await tmux(['new-session', '-d', '-s', session, '-x', '200', '-y', '50', '-c', cwd, ...run, ';', 'set-option', '-t', `=${session}:`, '@solwrk_skill', skill.id]);
  return res.code === 0
    ? { action: state === 'exited' ? 'started again (had exited)' : 'started', ok: true }
    : { action: 'failed', ok: false, detail: res.stderr.trim() };
}

export async function skillDown(skill: Skill): Promise<SkillResult> {
  const session = skillSession(skill.id);
  if (!(await listPanes()).some((p) => p.session === session)) return { action: 'not running', ok: true };
  const res = await tmux(['kill-session', '-t', `=${session}`]);
  return res.code === 0 ? { action: 'stopped', ok: true } : { action: 'failed', ok: false, detail: res.stderr.trim() };
}
