// The Skills view's backend: list the skills in skills/, save parameter values for this
// host, and start or stop a skill's session by asking the runner, as the lifecycle
// gateway does. A skill id is checked by shape and must name a folder inside skills/.
import { terminalIdForOther } from '../../shared/src/ids.js';
import { tmuxSocket } from '../../shared/src/paths.js';
import type { SkillDoc, SkillRun, SkillValues, SkillView } from '../../shared/src/protocol.js';
import {
  listSkillIds, loadSkill, savedSkillValues, saveSkillValues, SkillError, skillSession, skillsDir, skillValues, type Skill,
} from '../../shared/src/skills.js';
import { listPanes, runtimeOf, type PaneInfo } from '../../shared/src/tmux.js';
import { shown } from './configdocs.js';
import { FileError } from './files.js';
import { runWrk } from './lifecycle.js';

const DIR_TEXT = { workloads: 'the folder for new workloads', solwrk: 'the solWrk folder', home: 'your home folder' } as const;

function load(id: unknown): Skill {
  try {
    return loadSkill(id);
  } catch (err) {
    if (err instanceof SkillError && /^unknown skill/.test(err.message)) throw new FileError('unknown skill', 404);
    throw new FileError((err as Error).message, 422);
  }
}

/** The values in force for a skill: its defaults with the valid saved ones on top. */
const current = (skill: Skill): SkillValues => skillValues(skill, [savedSkillValues(skill.id)], false);

/** Values sent by the browser, checked strictly. */
function given(skill: Skill, values: unknown): SkillValues {
  try {
    return skillValues(skill, [current(skill), values], true);
  } catch (err) {
    throw new FileError((err as Error).message, 422);
  }
}

function view(id: string, panes: PaneInfo[]): { view: SkillView; skill: Skill | null } {
  const session = skillSession(id);
  const base = {
    id, session, terminalId: terminalIdForOther(tmuxSocket(), session),
    runtime: runtimeOf(panes.find((p) => p.session === session)), path: shown(`${skillsDir()}/${id}/SKILL.md`),
  };
  try {
    const skill = loadSkill(id);
    return {
      skill,
      view: {
        ...base, name: skill.name, description: skill.description, error: null, params: skill.params, values: current(skill),
        tools: skill.tools, permissionMode: skill.permissionMode, model: skill.model, dir: DIR_TEXT[skill.dir],
      },
    };
  } catch (err) {
    return {
      skill: null,
      view: { ...base, name: id, description: '', error: (err as Error).message, params: [], values: {}, tools: [], permissionMode: '', model: null, dir: '' },
    };
  }
}

export async function skillViews(): Promise<SkillView[]> {
  const panes = await listPanes();
  return listSkillIds().map((id) => view(id, panes).view);
}

export async function skillDoc(id: string): Promise<SkillDoc> {
  if (!listSkillIds().includes(id)) throw new FileError('unknown skill', 404);
  const one = view(id, await listPanes());
  return { ...one.view, text: one.skill?.body ?? '' };
}

export async function saveSkill(id: string, values: unknown): Promise<SkillDoc> {
  const skill = load(id);
  // What is saved replaces what was saved: a value put back to its default is dropped.
  let next: SkillValues;
  try {
    next = skillValues(skill, [values], true);
  } catch (err) {
    throw new FileError((err as Error).message, 422);
  }
  saveSkillValues(skill, next);
  return skillDoc(id);
}

const run = async (id: string, args: string[]): Promise<SkillRun> => {
  const res = await runWrk(args);
  const session = skillSession(id);
  return { ...res, session, terminalId: terminalIdForOther(tmuxSocket(), session) };
};

/** Start the skill's session with these values (not saved). Arguments go to execFile as an array. */
export async function spinSkill(id: string, values: unknown): Promise<SkillRun> {
  const skill = load(id);
  const all = given(skill, values);
  return run(id, ['skill', skill.id, ...skill.params.map((p) => `${p.key}=${String(all[p.key])}`)]);
}

export async function stopSkill(id: string): Promise<SkillRun> {
  return run(id, ['skill', load(id).id, '--stop']);
}
