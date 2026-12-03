import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { rmSync } from 'node:fs';
import { buildRoles } from '../shared/src/roledefs.js';
import { loadWorkload } from '../shared/src/spec.js';
import { isolate, makeProject, REPO } from './helpers.js';

const demo = () => buildRoles(loadWorkload(join(REPO, 'workloads', 'demo', 'workload.yaml')));

describe('the roles of a workload, as defined', () => {
  it('gives each role of the demo with the defaults applied', () => {
    const view = demo();
    expect(view).toMatchObject({ workload: 'demo1', namePrefix: 'demo-', activityHooks: true });
    expect(view.roles.map((r) => r.id)).toEqual(['mgr', 'worker', 'sh', 'recon']);
    const mgr = view.roles[0];
    expect(mgr).toMatchObject({
      kind: 'claude', name: 'demo-mgr', pin: true, defaultUp: true, front: null, model: null, error: null,
      permissionMode: 'acceptEdits', tools: ['Bash', 'Read', 'Write', 'Edit', 'Grep', 'Glob'],
      promptRef: 'prompts/mgr.md', promptSource: 'file', bootSource: 'inline', command: null,
    });
  });

  it('fills in the variables of the prompt and the boot turn', () => {
    const [mgr, worker] = demo().roles;
    expect(mgr.boot).toContain('You are the manager, `demo-mgr`');
    expect(worker.boot).toContain('wait for a dispatch from `demo-mgr`');
    expect(mgr.prompt).not.toMatch(/\{\{\w+\}\}/);
    expect(mgr.prompt!.length).toBeGreaterThan(50);
  });

  it('names the long texts in the command line instead of showing them', () => {
    const [mgr, , sh] = demo().roles;
    expect(mgr.launch).toBe(
      'claude --name demo-mgr --permission-mode acceptEdits --allowedTools Bash Read Write Edit Grep Glob --disallowedTools Agent \'mcp__*\' --append-system-prompt <prompt> --settings <activity hooks> <boot turn>');
    expect(sh).toMatchObject({ kind: 'shell', name: 'sh', permissionMode: null, tools: [], prompt: null, boot: null, promptRef: null });
    expect(sh.launch).toBe('login shell ($SHELL -i)');
  });

  describe('with fronts, the library and a role of its own', () => {
    const { dir } = isolate('roledefs');
    afterAll(() => rmSync(dir, { recursive: true, force: true }));
    const view = () => buildRoles(loadWorkload(makeProject(dir)));

    it('expands a fronted role into one definition per front', () => {
      const roles = view().roles;
      expect(roles.map((r) => r.id)).toEqual(['mgr', 'ask', 'wrk-alpha', 'wrk-beta', 'sh', 'quick']);
      expect(roles[2]).toMatchObject({ base: 'wrk', front: 'alpha', defaultUp: true, promptRef: 'builtin:worker', promptSource: 'builtin', bootSource: 'builtin' });
      expect(roles[3]).toMatchObject({ front: 'beta', defaultUp: false });
    });

    it('keeps what a role sets for itself, and a role without a boot turn', () => {
      const ask = view().roles[1];
      expect(ask).toMatchObject({ tools: ['Read', 'Grep'], bootRef: null, bootSource: null, boot: null });
      expect(ask.launch).toBe('claude --name ask --permission-mode acceptEdits --allowedTools Read Grep --disallowedTools Agent --append-system-prompt <prompt>');
    });

    it('shows a shell role by its command', () => {
      expect(view().roles[5]).toMatchObject({ kind: 'shell', command: 'echo bye; exit 3', launch: 'echo bye; exit 3', defaultUp: false });
    });
  });
});
