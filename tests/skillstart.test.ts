import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SkillParam, SkillView } from '../shared/src/protocol.js';
import { COMMANDS } from '../shared/src/shortcuts.js';
import {
  ADD_ROLE, GROOM_BOARD, HANDOFF, PLAN_BOARD, REVIEW_WORKLOAD, ROLE_SKILLS, SKILLS_MENU_LABEL, STATUS_REPORT, TRIAGE_FINDINGS, TUNE_PROMPT, WHY_STUCK, WORKLOAD_SKILLS,
  NEW_WORKLOAD, newWorkloadSkillStarted, planNewWorkloadSkill, planWorkloadSkill, roleSkillEntries, skillPanelTitle, workloadFileParts, workloadSkillStarted, type WorkloadSkill,
} from '../shared/src/skillstart.js';
import { REPO } from './helpers.js';

const param = (key: string, type: SkillParam['type']): SkillParam => ({ key, type, label: key, desc: '', default: type === 'bool' ? false : '' });
const viewOf = (entry: WorkloadSkill, over: Partial<SkillView> = {}): SkillView => ({
  id: entry.skill, name: entry.skill, description: 'Does one thing.', path: `skills/${entry.skill}/SKILL.md`, error: null,
  params: [param('workload', 'path'), param('file', 'text'), param('role', 'text')], values: {}, tools: ['Read'], permissionMode: 'acceptEdits',
  model: null, dir: 'the folder for new workloads', runtime: 'missing', session: `skill-${entry.skill}`, terminalId: `other:sock/skill-${entry.skill}`, ...over,
});
const view = (over: Partial<SkillView> = {}): SkillView => viewOf(ADD_ROLE, over);
const TEAM = { id: 'docs', file: '/srv/teams/docs/workload.yaml' };
// add-role through the one code path that serves every skill of a workload's menu
const planAddRole = (skills: SkillView[], workload: { id: string; file: string }) => planWorkloadSkill(ADD_ROLE, skills, workload);
const addRoleStarted = (run: Parameters<typeof workloadSkillStarted>[1], workload: string) => workloadSkillStarted(ADD_ROLE, run, workload);

describe('add-role: the workload file as folder and name', () => {
  it('splits at the last slash', () => {
    expect(workloadFileParts('/srv/teams/docs/workload.yaml')).toEqual({ folder: '/srv/teams/docs', name: 'workload.yaml' });
    expect(workloadFileParts('/workload.yaml')).toEqual({ folder: '/', name: 'workload.yaml' });
    expect(workloadFileParts('/a b/night.workload.yaml')).toEqual({ folder: '/a b', name: 'night.workload.yaml' });
  });
  it('refuses what names no file in a folder', () => {
    for (const bad of ['', 'workload.yaml', '/srv/teams/']) expect(workloadFileParts(bad)).toBeNull();
  });
});

describe('add-role: what the menu entry does', () => {
  it('spins with the folder of the workload file, and nothing else of the form', () => {
    expect(planAddRole([view({ id: 'new-workload' }), view()], TEAM)).toEqual({ do: 'spin', values: { workload: '/srv/teams/docs', file: '' } });
  });
  it('names the file when it is not workload.yaml, and clears a saved name when it is', () => {
    expect(planAddRole([view()], { id: 'night', file: '/srv/teams/docs/night.workload.yaml' }))
      .toEqual({ do: 'spin', values: { workload: '/srv/teams/docs', file: 'night.workload.yaml' } });
    expect(planAddRole([view({ values: { file: 'night.workload.yaml' } })], TEAM)).toMatchObject({ values: { file: '' } });
    // a skill file without the `file` parameter still gets the folder
    expect(planAddRole([view({ params: [param('workload', 'path')] })], TEAM)).toEqual({ do: 'spin', values: { workload: '/srv/teams/docs' } });
  });
  it('spins again a session whose program ended', () => {
    expect(planAddRole([view({ runtime: 'exited' })], TEAM)).toMatchObject({ do: 'spin' });
  });
  it('opens the session that runs, and says that it must be stopped first', () => {
    const plan = planAddRole([view({ runtime: 'up' })], TEAM);
    expect(plan).toMatchObject({ do: 'open', terminalId: 'other:sock/skill-add-role' });
    const text = (plan as { text: string }).text;
    expect(text).toContain('add-role is running already, possibly for another workload');
    expect(text).toContain('To add a role to docs, stop that session first');
    // also when the file was broken after the start: the session is what the user must find
    expect(planAddRole([view({ runtime: 'up', error: 'SKILL.md: description is missing', params: [] })], TEAM)).toMatchObject({ do: 'open' });
  });
  it('says so when the skill is missing', () => {
    const plan = planAddRole([view({ id: 'new-workload' })], TEAM);
    expect(plan.do).toBe('refuse');
    expect((plan as { text: string }).text).toContain('The add-role skill is not in the skills folder');
    expect(planAddRole([], TEAM).do).toBe('refuse');
  });
  it('says why when the skill does not load', () => {
    const plan = planAddRole([view({ error: 'SKILL.md: params[0].key must be a lowercase word', params: [] })], TEAM);
    expect(plan.do).toBe('refuse');
    expect((plan as { text: string }).text).toMatch(/does not load, so it cannot be started:\nSKILL\.md: params\[0\]\.key/);
  });
  it('refuses a skill file that cannot take the workload, and a workload file without a folder', () => {
    for (const params of [[], [param('workload', 'text')], [param('folder', 'path')]]) {
      const plan = planAddRole([view({ params })], TEAM);
      expect(plan.do).toBe('refuse');
      expect((plan as { text: string }).text).toContain('no path parameter "workload"');
    }
    expect(planAddRole([view()], { id: 'x', file: 'workload.yaml' })).toMatchObject({ do: 'refuse' });
  });
});

describe('add-role: what is said after the spin', () => {
  const run = (code: number, output: string) => ({ code, output, session: 'skill-add-role', terminalId: 'other:sock/skill-add-role' });
  it('opens the terminal of a session that started', () => {
    expect(addRoleStarted(run(0, 'skill add-role: started\n'), 'docs')).toMatchObject({ open: true, bad: false, text: expect.stringContaining('add-role started for docs') });
    expect(addRoleStarted(run(0, 'skill add-role: started again (had exited)\n'), 'docs')).toMatchObject({ open: true, bad: false });
  });
  it('opens the one that another browser started in between, with the notice', () => {
    const said = addRoleStarted(run(0, 'skill add-role: already running — the values of this call were not applied; stop it first to start again\n'), 'docs');
    expect(said).toMatchObject({ open: true, bad: true });
    expect(said.text).toContain('possibly for another workload');
  });
  it('shows what the runner said when nothing started', () => {
    expect(addRoleStarted(run(1, 'skill add-role: failed — no server\n'), 'docs')).toEqual({ open: false, bad: true, text: 'The add-role skill did not start:\nskill add-role: failed — no server' });
  });
});

describe('add-role: the names the cockpit and the manual use', () => {
  it('has one label for the menu entry and the palette command', () => {
    expect(ADD_ROLE).toMatchObject({ skill: 'add-role', label: 'Add a role…', command: 'team.addRole' });
    expect(COMMANDS.find((c) => c.id === 'team.addRole')).toMatchObject({ title: 'Add a role…', group: 'Team', defaults: [] });
    expect(skillPanelTitle('add-role')).toBe('skill · add-role');
  });
  it('is in the manual under that label', () => {
    for (const page of ['cockpit.md', 'workloads.md', 'skills-view.md']) {
      expect(readFileSync(join(REPO, 'help', 'guide', page), 'utf8'), page).toContain(`**${ADD_ROLE.label}**`);
    }
  });
});

describe('status-report: the same start, with its own words', () => {
  const plan = (skills: SkillView[], workload = TEAM) => planWorkloadSkill(STATUS_REPORT, skills, workload);
  const run = (code: number, output: string) => ({ code, output, session: 'skill-status-report', terminalId: 'other:sock/skill-status-report' });

  it('spins with the folder and the file name of the workload, beside an add-role that runs', () => {
    const skills = [view({ runtime: 'up' }), viewOf(STATUS_REPORT, { params: [param('workload', 'path'), param('file', 'text'), param('period', 'choice')] })];
    expect(plan(skills)).toEqual({ do: 'spin', values: { workload: '/srv/teams/docs', file: '' } });
    expect(plan(skills, { id: 'night', file: '/srv/teams/docs/night.workload.yaml' })).toEqual({ do: 'spin', values: { workload: '/srv/teams/docs', file: 'night.workload.yaml' } });
    expect(plan([viewOf(STATUS_REPORT, { runtime: 'exited' })])).toMatchObject({ do: 'spin' });
  });
  it('opens its own session when that runs, and names its own entry', () => {
    const got = plan([view(), viewOf(STATUS_REPORT, { runtime: 'up' })]);
    expect(got).toMatchObject({ do: 'open', terminalId: 'other:sock/skill-status-report' });
    const text = (got as { text: string }).text;
    expect(text).toContain('status-report is running already, possibly for another workload');
    expect(text).toContain('To write a status report for docs, stop that session first (Skills › status-report › Stop…), then choose "Status report…" again.');
  });
  it('refuses when the skill is missing, does not load, or cannot take the workload', () => {
    expect(plan([view()])).toEqual({ do: 'refuse', text: 'The status-report skill is not in the skills folder of this solWrk (skills/status-report/SKILL.md), so no status report can be written from here.' });
    expect((plan([viewOf(STATUS_REPORT, { error: 'SKILL.md: description is missing', params: [] })]) as { text: string }).text)
      .toBe('The status-report skill does not load, so it cannot be started:\nSKILL.md: description is missing\nSkills in the left menu shows it.');
    expect((plan([viewOf(STATUS_REPORT, { params: [param('workload', 'text')] })]) as { text: string }).text).toContain('The status-report skill has no path parameter "workload"');
    expect(plan([viewOf(STATUS_REPORT)], { id: 'x', file: 'workload.yaml' })).toMatchObject({ do: 'refuse' });
  });
  it('says what was started, what ran already, and what failed', () => {
    expect(workloadSkillStarted(STATUS_REPORT, run(0, 'skill status-report: started\n'), 'docs')).toEqual({
      open: true, bad: false,
      text: 'status-report started for docs. It reads the board, the findings and the reports, then writes one new file into the reports folder. It changes nothing else.',
    });
    expect(workloadSkillStarted(STATUS_REPORT, run(0, 'skill status-report: already running — the values of this call were not applied\n'), 'docs'))
      .toMatchObject({ open: true, bad: true, text: expect.stringContaining('To write a status report for docs') });
    expect(workloadSkillStarted(STATUS_REPORT, run(1, 'skill status-report: failed — no server\n'), 'docs'))
      .toEqual({ open: false, bad: true, text: 'The status-report skill did not start:\nskill status-report: failed — no server' });
  });
});

describe('every skill of the workload menu', () => {
  it('stands in the Skills submenu in the order of a team\'s life, and the palette lists the commands in that order', () => {
    expect(SKILLS_MENU_LABEL).toBe('Skills');
    expect(WORKLOAD_SKILLS).toEqual([ADD_ROLE, PLAN_BOARD, REVIEW_WORKLOAD, TUNE_PROMPT, WHY_STUCK, GROOM_BOARD, TRIAGE_FINDINGS, STATUS_REPORT, HANDOFF]);
    expect(WORKLOAD_SKILLS.map((e) => [e.skill, e.label, e.command])).toEqual([
      ['add-role', 'Add a role…', 'team.addRole'],
      ['plan-board', 'Plan the board…', 'team.planBoard'],
      ['review-workload', 'Review workload…', 'team.reviewWorkload'],
      ['tune-prompt', 'Tune a prompt…', 'team.tunePrompt'],
      ['why-stuck', 'Why stuck…', 'team.whyStuck'],
      ['groom-board', 'Groom the board…', 'team.groomBoard'],
      ['triage-findings', 'Triage findings…', 'team.triageFindings'],
      ['status-report', 'Status report…', 'team.statusReport'],
      ['handoff', 'Handoff note…', 'team.handoff'],
    ]);
    const team = COMMANDS.filter((c) => c.group === 'Team').map((c) => c.id);
    expect(team).toEqual(['team.start', 'team.restart', 'team.stop', ...WORKLOAD_SKILLS.map((e) => e.command)]);
  });
  it('has a skill folder, a palette command of its label without a default key, and its own words', () => {
    for (const entry of WORKLOAD_SKILLS) {
      expect(existsSync(join(REPO, 'skills', entry.skill, 'SKILL.md')), entry.skill).toBe(true);
      expect(COMMANDS.filter((c) => c.id === entry.command), entry.command).toEqual([{ id: entry.command, group: 'Team', title: entry.label, desc: entry.help, defaults: [] }]);
      expect(entry.label.endsWith('…'), entry.label).toBe(true);
      expect(entry.help.startsWith(`Spins the ${entry.skill} skill for the workload that is shown and opens its terminal; the skill `), entry.skill).toBe(true);
      for (const page of ['cockpit.md', 'workloads.md', 'skills-view.md']) {
        expect(readFileSync(join(REPO, 'help', 'guide', page), 'utf8'), `${entry.label} in ${page}`).toContain(`**${entry.label}**`);
      }
    }
    for (const key of ['skill', 'label', 'command', 'help', 'goal', 'missing', 'started'] as const) {
      expect(new Set(WORKLOAD_SKILLS.map((e) => e[key])).size, key).toBe(WORKLOAD_SKILLS.length);
    }
  });
  it('behaves as add-role does in every case: spin, exited, running, missing, invalid, no workload parameter, failed spin', () => {
    const run = (id: string, code: number, output: string) => ({ code, output, session: `skill-${id}`, terminalId: `other:sock/skill-${id}` });
    for (const entry of WORKLOAD_SKILLS) {
      const id = entry.skill;
      const plan = (skills: SkillView[]) => planWorkloadSkill(entry, skills, TEAM);
      expect(plan([viewOf(entry)]), id).toEqual({ do: 'spin', values: { workload: '/srv/teams/docs', file: '' } });
      expect(plan([viewOf(entry, { runtime: 'exited' })]), id).toMatchObject({ do: 'spin' });
      const open = plan([viewOf(entry, { runtime: 'up' })]);
      expect(open, id).toMatchObject({ do: 'open', terminalId: `other:sock/skill-${id}` });
      expect((open as { text: string }).text, id).toBe(
        `${id} is running already, possibly for another workload. This is its terminal: it keeps the values it was started with.\n` +
        `To ${entry.goal} docs, stop that session first (Skills › ${id} › Stop…), then choose "${entry.label}" again.`,
      );
      expect(plan([]), id).toEqual({ do: 'refuse', text: `The ${id} skill is not in the skills folder of this solWrk (skills/${id}/SKILL.md), so ${entry.missing}.` });
      expect((plan([viewOf(entry, { error: 'SKILL.md: description is missing', params: [] })]) as { text: string }).text, id).toContain(`The ${id} skill does not load, so it cannot be started:`);
      expect((plan([viewOf(entry, { params: [param('workload', 'text')] })]) as { text: string }).text, id).toContain(`The ${id} skill has no path parameter "workload"`);
      expect(workloadSkillStarted(entry, run(id, 0, `skill ${id}: started\n`), 'docs'), id).toEqual({ open: true, bad: false, text: `${id} started for docs. ${entry.started}` });
      expect(workloadSkillStarted(entry, run(id, 0, `skill ${id}: already running — the values of this call were not applied\n`), 'docs'), id).toMatchObject({ open: true, bad: true });
      expect(workloadSkillStarted(entry, run(id, 1, `skill ${id}: failed — no server\n`), 'docs'), id).toEqual({ open: false, bad: true, text: `The ${id} skill did not start:\nskill ${id}: failed — no server` });
    }
  });
});

describe('values handed over besides the workload', () => {
  it('are sent when the skill has the parameter, and never replace the workload', () => {
    expect(planWorkloadSkill(WHY_STUCK, [viewOf(WHY_STUCK)], TEAM, { role: 'wrk-api' })).toEqual({ do: 'spin', values: { role: 'wrk-api', workload: '/srv/teams/docs', file: '' } });
    expect(planWorkloadSkill(WHY_STUCK, [viewOf(WHY_STUCK)], TEAM, { role: 'mgr', workload: '/elsewhere', file: 'other.yaml' }))
      .toEqual({ do: 'spin', values: { role: 'mgr', workload: '/srv/teams/docs', file: '' } });
    expect(planWorkloadSkill(WHY_STUCK, [viewOf(WHY_STUCK)], TEAM)).toEqual({ do: 'spin', values: { workload: '/srv/teams/docs', file: '' } });
  });
  it('are left out when the skill file has no such parameter, so the spin is not refused and the skill asks', () => {
    const noRole = viewOf(WHY_STUCK, { params: [param('workload', 'path'), param('file', 'text')] });
    expect(planWorkloadSkill(WHY_STUCK, [noRole], TEAM, { role: 'mgr' })).toEqual({ do: 'spin', values: { workload: '/srv/teams/docs', file: '' } });
  });
  it('do not change what is said when the session runs or the skill is missing', () => {
    expect(planWorkloadSkill(TUNE_PROMPT, [viewOf(TUNE_PROMPT, { runtime: 'up' })], TEAM, { role: 'mgr' })).toEqual(planWorkloadSkill(TUNE_PROMPT, [viewOf(TUNE_PROMPT, { runtime: 'up' })], TEAM));
    expect(planWorkloadSkill(TUNE_PROMPT, [], TEAM, { role: 'mgr' })).toMatchObject({ do: 'refuse' });
  });
});

describe('the skill entries of a role\'s menu', () => {
  const entries = (role: Parameters<typeof roleSkillEntries>[0]) => roleSkillEntries(role).map((one) => [one.label, one.entry.skill, one.extra]);
  it('offers both to a Claude role, with its id', () => {
    expect(entries({ id: 'mgr', front: null, kind: 'claude' })).toEqual([
      ['Tune this role\'s prompt…', 'tune-prompt', { role: 'mgr' }],
      ['Why is this role stuck…', 'why-stuck', { role: 'mgr' }],
    ]);
  });
  it('hands tune-prompt the id of the workload file for a front, and why-stuck the id of the one session', () => {
    expect(entries({ id: 'wrk-alpha', front: 'alpha', kind: 'claude' })).toEqual([
      ['Tune this role\'s prompt…', 'tune-prompt', { role: 'wrk' }],
      ['Why is this role stuck…', 'why-stuck', { role: 'wrk-alpha' }],
    ]);
    expect(entries({ id: 'w-a-b', front: 'a-b', kind: 'claude' })[0][2]).toEqual({ role: 'w' });
  });
  it('offers a shell only why-stuck: it has no prompt', () => {
    expect(entries({ id: 'sh', front: null, kind: 'shell' })).toEqual([['Why is this role stuck…', 'why-stuck', { role: 'sh' }]]);
  });
  it('uses skills of the workload menu, each with a role parameter in its file, and is in the manual', () => {
    for (const one of ROLE_SKILLS) {
      expect(WORKLOAD_SKILLS, one.label).toContain(one.entry);
      expect(readFileSync(join(REPO, 'skills', one.entry.skill, 'SKILL.md'), 'utf8'), one.label).toMatch(/^ {2}- key: role\n {4}label: .+\n {4}type: text$/m);
      expect(readFileSync(join(REPO, 'skills', one.entry.skill, 'SKILL.md'), 'utf8'), one.label).toContain(`"${one.label}" in a role's menu fills it in.`);
      for (const page of ['cockpit.md', 'workloads.md', 'skills-view.md']) {
        expect(readFileSync(join(REPO, 'help', 'guide', page), 'utf8'), `${one.label} in ${page}`).toContain(`**${one.label}**`);
      }
    }
  });
});

describe('new-workload: "An interview with Claude" in the New workload dialog', () => {
  const nw = (over: Partial<SkillView> = {}): SkillView => view({
    id: 'new-workload', session: 'skill-new-workload', terminalId: 'other:sock/skill-new-workload',
    params: [param('name', 'text'), param('objective', 'text'), param('folder', 'path')], ...over,
  });
  const run = (code: number, output: string) => ({ code, output, session: 'skill-new-workload', terminalId: 'other:sock/skill-new-workload' });
  const typed = { name: 'docs', folder: '/srv/teams' };

  it('spins with the name and the folder of the dialog, and nothing else of the form', () => {
    expect(planNewWorkloadSkill([view(), nw()], typed)).toEqual({ do: 'spin', values: { folder: '/srv/teams', name: 'docs' } });
    expect(planNewWorkloadSkill([nw({ runtime: 'exited' })], typed)).toMatchObject({ do: 'spin' });
  });
  it('sends an empty name too, so a saved one does not name the new workload', () => {
    expect(planNewWorkloadSkill([nw({ values: { name: 'old' } })], { name: '', folder: '~/teams' })).toEqual({ do: 'spin', values: { folder: '~/teams', name: '' } });
    // a skill file without the `name` parameter still gets the folder
    expect(planNewWorkloadSkill([nw({ params: [param('folder', 'path')] })], typed)).toEqual({ do: 'spin', values: { folder: '/srv/teams' } });
  });
  it('opens the session that runs, and says that it keeps its values', () => {
    const plan = planNewWorkloadSkill([nw({ runtime: 'up', error: 'SKILL.md: description is missing', params: [] })], typed);
    expect(plan).toMatchObject({ do: 'open', terminalId: 'other:sock/skill-new-workload' });
    expect((plan as { text: string }).text).toContain('new-workload is running already');
    expect((plan as { text: string }).text).toContain('stop that session first (Skills › new-workload › Stop…)');
  });
  it('refuses when the skill is missing, does not load, or cannot take the folder', () => {
    expect((planNewWorkloadSkill([view()], typed) as { text: string }).text).toContain('The new-workload skill is not in the skills folder');
    expect((planNewWorkloadSkill([nw({ error: 'SKILL.md: description is missing', params: [] })], typed) as { text: string }).text)
      .toBe('The new-workload skill does not load, so it cannot be started:\nSKILL.md: description is missing\nSkills in the left menu shows it.');
    for (const params of [[], [param('folder', 'text')], [param('name', 'text')]]) {
      const plan = planNewWorkloadSkill([nw({ params })], typed);
      expect(plan.do).toBe('refuse');
      expect((plan as { text: string }).text).toContain('no path parameter "folder"');
    }
  });
  it('says what was started, what ran already, and what failed', () => {
    expect(newWorkloadSkillStarted(run(0, 'skill new-workload: started\n'), '/srv/teams')).toEqual({
      open: true, bad: false,
      text: 'new-workload started in /srv/teams. It asks its questions in this terminal; nothing is written before you say yes, and nothing is started.',
    });
    expect(newWorkloadSkillStarted(run(0, 'skill new-workload: already running — the values of this call were not applied\n'), '/srv/teams'))
      .toMatchObject({ open: true, bad: true, text: expect.stringContaining('running already') });
    expect(newWorkloadSkillStarted(run(1, 'skill new-workload: failed — no server\n'), '/srv/teams'))
      .toEqual({ open: false, bad: true, text: 'The new-workload skill did not start:\nskill new-workload: failed — no server' });
  });
  it('hands over parameters the shipped skill declares, and the manual names the choice', () => {
    const text = readFileSync(join(REPO, 'skills', 'new-workload', 'SKILL.md'), 'utf8');
    expect(text).toMatch(/- key: name\n\s+label: [^\n]+\n\s+type: text/);
    expect(text).toMatch(/- key: folder\n\s+label: [^\n]+\n\s+type: path/);
    for (const page of ['guide/config-view.md', 'skills/new-workload.md']) {
      expect(readFileSync(join(REPO, 'help', page), 'utf8'), page).toContain(`**${NEW_WORKLOAD.label}**`);
    }
  });
});
