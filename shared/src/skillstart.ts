// Starting a skill for one workload, from the workload's menu, a role's menu or the palette:
// add-role, plan-board, … handoff. Each such skill takes the workload as the same two
// parameters, so one entry in WORKLOAD_SKILLS is all that tells them apart. Two of them
// also take a role, and have an entry in a role's menu (ROLE_SKILLS).
// What to do is decided here, from the list of skills the backend gave: spin it with the
// workload handed over, open the session that runs already, or say why neither is possible.
// Pure, and free of Node code: the frontend carries the decision out, vitest covers it.
import { baseOf, type RoleRef } from './fronts.js';
import type { SkillRun, SkillValues, SkillView } from './protocol.js';

/** The `path` parameter of such a skill that takes the folder of the workload file. */
export const WORKLOAD_FOLDER_PARAM = 'workload';
/** The parameter that takes the name of a workload file that is not `workload.yaml`. */
export const WORKLOAD_FILE_PARAM = 'file';
/** The parameter of tune-prompt and why-stuck that takes the role. */
export const ROLE_PARAM = 'role';
/** The entry of the workload's menu that holds the skills, each as an entry of its submenu. */
export const SKILLS_MENU_LABEL = 'Skills';

/** A skill that is started for one workload, and the words the cockpit uses for it. */
export interface WorkloadSkill {
  /** The skill id: its folder in skills/. */
  skill: string;
  /** The menu entry, and the title of the palette command. */
  label: string;
  /** The id of the palette command (shared/src/shortcuts.ts). */
  command: string;
  /** What the palette and the manual say the command does. */
  help: string;
  /** Ends "To … <workload>, stop that session first". */
  goal: string;
  /** Ends "The skill is not in the skills folder …, so …". */
  missing: string;
  /** Said after "<skill> started for <workload>." */
  started: string;
}

const spins = (skill: string, does: string): string => `Spins the ${skill} skill for the workload that is shown and opens its terminal; the skill ${does}`;

export const ADD_ROLE: WorkloadSkill = {
  skill: 'add-role',
  label: 'Add a role…',
  command: 'team.addRole',
  help: spins('add-role', 'interviews you, then writes one role into the workload file.'),
  goal: 'add a role to',
  missing: 'no role can be added from here',
  started: 'It asks its questions in this terminal; nothing is written before you say yes.',
};

export const PLAN_BOARD: WorkloadSkill = {
  skill: 'plan-board',
  label: 'Plan the board…',
  command: 'team.planBoard',
  help: spins('plan-board', 'turns an objective into tasks, shows them as a table, and appends them to the board after your yes.'),
  goal: 'plan the board of',
  missing: 'no tasks can be planned from here',
  started: 'It asks for the objective and shows the tasks as a table; no row is appended before you say yes.',
};

export const REVIEW_WORKLOAD: WorkloadSkill = {
  skill: 'review-workload',
  label: 'Review workload…',
  command: 'team.reviewWorkload',
  help: spins('review-workload', 'reads the workload file, the prompts and the board, then lists what to change, ordered by severity. It changes nothing.'),
  goal: 'review',
  missing: 'no review can be started from here',
  started: 'It reads the workload file, its prompts and the board, then lists its findings in this terminal. It changes nothing.',
};

export const TUNE_PROMPT: WorkloadSkill = {
  skill: 'tune-prompt',
  label: 'Tune a prompt…',
  command: 'team.tunePrompt',
  help: spins('tune-prompt', 'reads what one Claude role did, shows the smallest change to its prompt as a diff, and writes after your yes.'),
  goal: 'tune a prompt of',
  missing: 'no prompt can be tuned from here',
  started: 'It reads the prompt of one role and what the role did, then shows a change as a diff; nothing is written before you say yes.',
};

export const WHY_STUCK: WorkloadSkill = {
  skill: 'why-stuck',
  label: 'Why stuck…',
  command: 'team.whyStuck',
  help: spins('why-stuck', 'explains one role that exited, hangs, keeps asking or does the wrong thing: the likely cause, the evidence, and the command to run or the line to change. It changes nothing.'),
  goal: 'find out why a role is stuck in',
  missing: 'no stuck role can be explained from here',
  started: 'It reads the state of the role, the workload file and the board, and asks before it reads a log or a screen. It changes nothing.',
};

export const GROOM_BOARD: WorkloadSkill = {
  skill: 'groom-board',
  label: 'Groom the board…',
  command: 'team.groomBoard',
  help: spins('groom-board', 'reports stale claims, tasks that can never be picked and malformed rows, with the command that corrects each. It appends a row only when its "Append the fixes" is on, after your yes.'),
  goal: 'groom the board of',
  missing: 'the board cannot be groomed from here',
  started: 'It reads the board and reports what rots on it, with the command for each fix. It appends a row only when "Append the fixes" is on, after your yes.',
};

export const TRIAGE_FINDINGS: WorkloadSkill = {
  skill: 'triage-findings',
  label: 'Triage findings…',
  command: 'team.triageFindings',
  help: spins('triage-findings', 'groups the findings that say the same, lists contradictions and what is unfiled, and names the work that is not on the board. It writes a note or board rows only after your yes.'),
  goal: 'triage the findings of',
  missing: 'the findings cannot be triaged from here',
  started: 'It reads the findings, the board and the reports, and shows its result in this terminal. It writes a note or board rows only after your yes, and never changes a finding.',
};

export const STATUS_REPORT: WorkloadSkill = {
  skill: 'status-report',
  label: 'Status report…',
  command: 'team.statusReport',
  help: spins('status-report', 'reads the board, the findings and the reports, then writes one dated report into the reports folder.'),
  goal: 'write a status report for',
  missing: 'no status report can be written from here',
  started: 'It reads the board, the findings and the reports, then writes one new file into the reports folder. It changes nothing else.',
};

export const HANDOFF: WorkloadSkill = {
  skill: 'handoff',
  label: 'Handoff note…',
  command: 'team.handoff',
  help: spins('handoff', 'reads what each Claude role held on the board, its findings and the end of its output log, then writes one dated handoff note into the reports folder after your yes.'),
  goal: 'write a handoff note for',
  missing: 'no handoff note can be written from here',
  started: 'It reads the board, the findings, the reports and, if you allow it, the end of the output logs, then shows the note. It writes one file after your yes and stops nothing.',
};

/** In the order of the Skills submenu of the workload's menu: the life of a team. */
export const WORKLOAD_SKILLS: readonly WorkloadSkill[] = [
  ADD_ROLE, PLAN_BOARD, REVIEW_WORKLOAD, TUNE_PROMPT, WHY_STUCK, GROOM_BOARD, TRIAGE_FINDINGS, STATUS_REPORT, HANDOFF,
];

/** An entry of a role's menu that starts a workload skill with that role handed over. */
export interface RoleSkill {
  entry: WorkloadSkill;
  /** The entry of the role's menu. */
  label: string;
  /** True: only a Claude role has the entry. */
  claudeOnly: boolean;
  /** What the skill's `role` parameter gets. */
  roleValue: (role: RoleRef) => string;
}

/** In the order of the role's menu. */
export const ROLE_SKILLS: readonly RoleSkill[] = [
  // tune-prompt takes the id as the workload file writes it: the fronts of a role share one prompt.
  { entry: TUNE_PROMPT, label: 'Tune this role\'s prompt…', claudeOnly: true, roleValue: baseOf },
  // why-stuck looks at one session: a role with fronts exists only as `<id>-<front>`.
  { entry: WHY_STUCK, label: 'Why is this role stuck…', claudeOnly: false, roleValue: (role) => role.id },
];

/** The skill entries of one role's menu, each with the values to hand over on top of the workload. */
export function roleSkillEntries(role: RoleRef & { kind: 'claude' | 'shell' }): { entry: WorkloadSkill; label: string; extra: SkillValues }[] {
  return ROLE_SKILLS.filter((one) => !one.claudeOnly || role.kind === 'claude')
    .map((one) => ({ entry: one.entry, label: one.label, extra: { [ROLE_PARAM]: one.roleValue(role) } }));
}

/** The title of a skill's terminal panel. */
export const skillPanelTitle = (id: string): string => `skill · ${id}`;

/** A workload file as its folder and its name. Null for a path that names no file in a folder. */
export function workloadFileParts(file: string): { folder: string; name: string } | null {
  const cut = file.lastIndexOf('/');
  const name = file.slice(cut + 1);
  if (cut < 0 || name === '') return null;
  return { folder: file.slice(0, cut) || '/', name };
}

export type SkillStart =
  /** Nothing can be started; `text` says why. */
  | { do: 'refuse'; text: string }
  /** The one session of the skill runs: show it, and say that it was not started anew. */
  | { do: 'open'; terminalId: string; text: string }
  /** Spin the skill with these values on top of the ones in force. They are not saved. */
  | { do: 'spin'; values: SkillValues };

const running = (entry: WorkloadSkill, workload: string): string =>
  `${entry.skill} is running already, possibly for another workload. This is its terminal: it keeps the values it was started with.\n` +
  `To ${entry.goal} ${workload}, stop that session first (Skills › ${entry.skill} › Stop…), then choose "${entry.label}" again.`;

/**
 * What the menu entry of a skill does for a workload, given the skills as `GET /api/skills` lists them.
 * `extra` are values to hand over besides the workload (the role, from a role's menu). One the skill
 * has no parameter for is left out, so the skill asks for it; none can replace the workload.
 */
export function planWorkloadSkill(entry: WorkloadSkill, skills: SkillView[], workload: { id: string; file: string }, extra: SkillValues = {}): SkillStart {
  const skill = skills.find((s) => s.id === entry.skill);
  if (!skill) {
    return { do: 'refuse', text: `The ${entry.skill} skill is not in the skills folder of this solWrk (skills/${entry.skill}/SKILL.md), so ${entry.missing}.` };
  }
  // A session that runs is shown even when the file was broken since: it is what the user must stop.
  if (skill.runtime === 'up') return { do: 'open', terminalId: skill.terminalId, text: running(entry, workload.id) };
  if (skill.error !== null) {
    return { do: 'refuse', text: `The ${entry.skill} skill does not load, so it cannot be started:\n${skill.error}\nSkills in the left menu shows it.` };
  }
  if (!skill.params.some((p) => p.key === WORKLOAD_FOLDER_PARAM && p.type === 'path')) {
    return { do: 'refuse', text: `The ${entry.skill} skill has no path parameter "${WORKLOAD_FOLDER_PARAM}", so the workload cannot be handed to it. Spin it from Skills in the left menu.` };
  }
  const parts = workloadFileParts(workload.file);
  if (!parts) return { do: 'refuse', text: `The workload file of ${workload.id} has no folder: ${workload.file}` };
  const declared = Object.entries(extra).filter(([key]) => skill.params.some((p) => p.key === key));
  const values: SkillValues = { ...Object.fromEntries(declared), [WORKLOAD_FOLDER_PARAM]: parts.folder };
  // Always sent when the skill has it, so a saved value never names another workload's file.
  if (skill.params.some((p) => p.key === WORKLOAD_FILE_PARAM && p.type === 'text')) values[WORKLOAD_FILE_PARAM] = parts.name === 'workload.yaml' ? '' : parts.name;
  return { do: 'spin', values };
}

/** What to tell the user after the spin was asked for. `open` says whether there is a terminal to show. */
export function workloadSkillStarted(entry: WorkloadSkill, run: SkillRun, workload: string): { open: boolean; text: string; bad: boolean } {
  if (run.code !== 0) return { open: false, text: `The ${entry.skill} skill did not start:\n${run.output.trim()}`, bad: true };
  // Another browser, or a shell, started it in the moment between the look and the spin.
  if (run.output.includes('already running')) return { open: true, text: running(entry, workload), bad: true };
  return { open: true, text: `${entry.skill} started for ${workload}. ${entry.started}`, bad: false };
}

/** The new-workload skill as a starting point of the "New workload" dialog, and the words the dialog uses for it. */
export const NEW_WORKLOAD = {
  skill: 'new-workload',
  /** The id of the dialog's "Start from" choice. No file template has it. */
  choice: 'skill',
  label: 'An interview with Claude',
  desc: 'Spins the new-workload skill in a new terminal that starts in the folder above. It asks what the team is for, then writes the workload file and its role prompts after your yes.',
  /** The dialog's button while this choice is taken. */
  action: 'Start the interview',
  /** The `text` parameter that takes the name typed in the dialog. */
  nameParam: 'name',
  /** The `path` parameter that takes the folder typed in the dialog. A session of a skill starts in it (shared/src/skills.ts). */
  folderParam: 'folder',
} as const;

const newWorkloadRunning = (): string =>
  `${NEW_WORKLOAD.skill} is running already. This is its terminal: it keeps the name and the folder it was started with.\n` +
  `To start it with what you typed, stop that session first (Skills › ${NEW_WORKLOAD.skill} › Stop…), then start the interview again.`;

/**
 * What "An interview with Claude" in the New workload dialog does, given the skills as `GET /api/skills`
 * lists them. The name may be empty: the interview settles it. Both values are always sent, so a value
 * saved in the Skills view never replaces what the dialog shows.
 */
export function planNewWorkloadSkill(skills: SkillView[], typed: { name: string; folder: string }): SkillStart {
  const id = NEW_WORKLOAD.skill;
  const skill = skills.find((s) => s.id === id);
  if (!skill) return { do: 'refuse', text: `The ${id} skill is not in the skills folder of this solWrk (skills/${id}/SKILL.md), so no interview can be started. Choose another starting point.` };
  if (skill.runtime === 'up') return { do: 'open', terminalId: skill.terminalId, text: newWorkloadRunning() };
  if (skill.error !== null) return { do: 'refuse', text: `The ${id} skill does not load, so it cannot be started:\n${skill.error}\nSkills in the left menu shows it.` };
  if (!skill.params.some((p) => p.key === NEW_WORKLOAD.folderParam && p.type === 'path')) {
    return { do: 'refuse', text: `The ${id} skill has no path parameter "${NEW_WORKLOAD.folderParam}", so the folder cannot be handed to it. Spin it from Skills in the left menu.` };
  }
  const values: SkillValues = { [NEW_WORKLOAD.folderParam]: typed.folder };
  if (skill.params.some((p) => p.key === NEW_WORKLOAD.nameParam && p.type === 'text')) values[NEW_WORKLOAD.nameParam] = typed.name;
  return { do: 'spin', values };
}

/** What to tell the user after that spin was asked for. `open` says whether there is a terminal to show. */
export function newWorkloadSkillStarted(run: SkillRun, folder: string): { open: boolean; text: string; bad: boolean } {
  if (run.code !== 0) return { open: false, text: `The ${NEW_WORKLOAD.skill} skill did not start:\n${run.output.trim()}`, bad: true };
  if (run.output.includes('already running')) return { open: true, text: newWorkloadRunning(), bad: true };
  return { open: true, text: `${NEW_WORKLOAD.skill} started in ${folder}. It asks its questions in this terminal; nothing is written before you say yes, and nothing is started.`, bad: false };
}
