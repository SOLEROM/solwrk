import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { launchArgv, loadWorkload, parseWorkload, renderRole, templateVars } from '../shared/src/spec.js';
import { render } from '../shared/src/template.js';
import { REPO, TEAM } from './helpers.js';

const parse = (yaml: string) => parseWorkload(yaml, '/nowhere/workload.yaml');

describe('workload spec', () => {
  it('loads both shipped examples', () => {
    const orchard = loadWorkload(join(REPO, 'workloads/orchard/workload.yaml'));
    expect(orchard.roles.map((r) => r.id)).toEqual(['mgr', 'scribe', 'ask', 'wrk-gateway', 'wrk-ingest', 'wrk-scheduler', 'wrk-storage', 'logs']);
    expect(orchard.roles.filter((r) => r.defaultUp).map((r) => r.id)).toEqual(['mgr', 'scribe', 'ask', 'wrk-gateway', 'wrk-ingest', 'logs']);
    const km = loadWorkload(join(REPO, 'workloads/docs-km/workload.yaml'));
    expect(km.roles.find((r) => r.id === 'mgr')?.name).toBe('km-mgr');
    expect(km.board?.frontField).toBe('area');
    expect(renderRole(km, km.roles.find((r) => r.id === 'wrk-guides')!).prompt).toContain('`km-mgr`');
  });

  it('builds the three load-bearing flags, the prompt and the boot turn from the spec', () => {
    const w = parse(TEAM);
    const argv = launchArgv(w, w.roles.find((r) => r.id === 'wrk-alpha')!, { SOLWRK_CLAUDE: 'claude' });
    expect(argv.slice(0, 5)).toEqual(['claude', '--name', 'wrk-alpha', '--permission-mode', 'acceptEdits']);
    expect(argv.slice(5, 12)).toEqual(['--allowedTools', 'Bash', 'Read', 'Write', 'Edit', 'Grep', 'Glob']);
    expect(argv.slice(12, 14)).toEqual(['--disallowedTools', 'Agent']);
    expect(argv[14]).toBe('--append-system-prompt');
    expect(argv[15]).toContain('pinned to ONE front:\n**alpha**');
    expect(argv[16]).toMatch(/^BOOT: You are `wrk-alpha`/);
    expect(argv.join(' ')).not.toMatch(/\{\{/);
    const ask = launchArgv(w, w.roles.find((r) => r.id === 'ask')!, {});
    expect(ask.slice(5, 8)).toEqual(['--allowedTools', 'Read', 'Grep']);
    expect(ask).toHaveLength(12); // no boot turn declared
    expect(launchArgv(w, w.roles.find((r) => r.id === 'sh')!, { SHELL: '/bin/sh' })).toEqual(['/bin/sh', '-lc', 'PATH="${WRK_BIN:+$WRK_BIN:}$PATH"; export PATH; exec sh']);
  });

  it('starts Claude roles with the workload-level claude_command when set', () => {
    const base = parse(TEAM);
    expect(base.claudeCommand).toBeNull();
    // Falls back to SOLWRK_CLAUDE, then 'claude'.
    expect(launchArgv(base, base.roles.find((r) => r.id === 'ask')!, { SOLWRK_CLAUDE: 'claude-dev' })[0]).toBe('claude-dev');
    expect(launchArgv(base, base.roles.find((r) => r.id === 'ask')!, {})[0]).toBe('claude');
    // The yaml value wins over the env var.
    const w = parse(TEAM.replace('root: .', 'root: .\nclaude_command: claude-alt'));
    expect(w.claudeCommand).toBe('claude-alt');
    expect(launchArgv(w, w.roles.find((r) => r.id === 'ask')!, { SOLWRK_CLAUDE: 'claude-dev' })[0]).toBe('claude-alt');
    // Shell roles are not affected.
    expect(launchArgv(w, w.roles.find((r) => r.id === 'sh')!, { SHELL: '/bin/sh' })[0]).toBe('/bin/sh');
    expect(() => parse('name: x\nclaude_command: "bad name"\nroles: [{id: a, kind: shell}]\n'))
      .toThrow(/:2: claude_command must be a command name or path/);
    // A role may have its own command: it wins over the workload's and the env var.
    const own = parse(TEAM.replace('root: .', 'root: .\nclaude_command: claude-alt').replace('tools: [Read, Grep]', 'tools: [Read, Grep], claude_command: bin/cld-ask'));
    expect(own.roles.find((r) => r.id === 'ask')!.claudeCommand).toBe('bin/cld-ask');
    expect(launchArgv(own, own.roles.find((r) => r.id === 'ask')!, { SOLWRK_CLAUDE: 'claude-dev' })[0]).toBe('bin/cld-ask');
    expect(launchArgv(own, own.roles.find((r) => r.id === 'mgr')!, {})[0]).toBe('claude-alt');
    expect(() => parse('name: x\nroles: [{id: a, prompt: "builtin:ask", claude_command: "bad name"}]\n')).toThrow(/claude_command must be a command name or path/);
    expect(() => parse('name: x\nroles: [{id: a, kind: shell, claude_command: cld}]\n')).toThrow(/claude_command does not apply to a shell role/);
  });

  it('reads the workspace group key, which is the name when the file sets none', () => {
    expect(parse(TEAM).base).toBe('demo');
    const w = parse(TEAM.replace('root: .', 'root: .\nbase: grp-1'));
    expect(w).toMatchObject({ name: 'demo', base: 'grp-1' });
    expect(render('{{workload}}/{{base}}', templateVars(w, w.roles[0]))).toBe('demo/grp-1');
    expect(() => parse(TEAM.replace('root: .', 'root: .\nbase: "no spaces"'))).toThrow(/:3: base /);
  });

  it('reads how a role\'s panel looks, and takes only hex colors', () => {
    const plain = parse(TEAM).roles[0];
    expect(plain).toMatchObject({ titleSide: 'right', titleColor: null, borderColor: null, borderWidth: null, bgcolor: null });
    const look = 'title_side: left, title_color: "#58a6ff", border_color: "#3f5", border_width: 3, bgcolor: "#1a1e26"';
    const w = parse(TEAM.replace('kind: shell, command: "exec sh"', `kind: shell, command: "exec sh", ${look}`).replace('fronts: [alpha, beta]', 'fronts: [alpha, beta], bgcolor: "#000000"'));
    expect(w.roles.find((r) => r.id === 'sh')).toMatchObject({ titleSide: 'left', titleColor: '#58a6ff', borderColor: '#3f5', borderWidth: 3, bgcolor: '#1a1e26' });
    // every front of a role gets the look of the role
    expect(w.roles.filter((r) => r.base === 'wrk').map((r) => r.bgcolor)).toEqual(['#000000', '#000000']);
    const bad = (extra: string) => () => parse(`name: x\nroles: [{id: a, kind: shell, ${extra}}]\n`);
    expect(bad('bgcolor: red')).toThrow(/bgcolor must be a hex color/);
    expect(bad('title_color: "#12345"')).toThrow(/title_color must be a hex color/);
    expect(bad('border_color: "#fff; background: url(x)"')).toThrow(/border_color must be a hex color/);
    expect(bad('border_width: 6')).toThrow(/border_width/);
    expect(bad('title_side: top')).toThrow(/title_side/);
  });

  it('takes the Agent tool away from every Claude role unless the file says otherwise', () => {
    const flag = (yaml: string, id: string): string[] => {
      const w = parse(yaml);
      const argv = launchArgv(w, w.roles.find((r) => r.id === id)!, {});
      const at = argv.indexOf('--disallowedTools');
      return at < 0 ? [] : argv.slice(at + 1, argv.indexOf('--append-system-prompt'));
    };
    expect(parse(TEAM).roles.find((r) => r.id === 'ask')!.disallowedTools).toEqual(['Agent']);
    expect(flag(TEAM, 'ask')).toEqual(['Agent']);
    // the defaults of the file replace the built-in list, a role replaces the defaults
    const own = TEAM.replace('root: .', 'root: .\ndefaults:\n  disallowed_tools: [Agent, WebFetch]').replace('tools: [Read, Grep]', 'tools: [Read, Grep], disallowed_tools: [Task]');
    expect(flag(own, 'mgr')).toEqual(['Agent', 'WebFetch']);
    expect(flag(own, 'ask')).toEqual(['Task']);
    // an empty list: no flag at all, so the role may start subagents
    const open = TEAM.replace('tools: [Read, Grep]', 'tools: [Read, Grep], disallowed_tools: []');
    const w = parse(open);
    expect(launchArgv(w, w.roles.find((r) => r.id === 'ask')!, {})).not.toContain('--disallowedTools');
    expect(flag(open, 'mgr')).toEqual(['Agent']);
    expect(() => parse('name: x\nroles: [{id: a, kind: shell, disallowed_tools: [Agent]}]\n')).toThrow(/disallowed_tools does not apply to a shell role/);
    expect(() => parse('name: x\nroles: [{id: a, prompt: "builtin:ask", disallowed_tools: ["--settings"]}]\n')).toThrow(/must be a tool name/);
    // Claude's own pattern for a group of tools: every MCP tool, or those of one server.
    const noMcp = parse(TEAM.replace('tools: [Read, Grep]', 'tools: [Read, Grep], disallowed_tools: [Agent, "mcp__*", "mcp__files__*"]'));
    const argv = launchArgv(noMcp, noMcp.roles.find((r) => r.id === 'ask')!, {});
    expect(argv.slice(argv.indexOf('--disallowedTools'), argv.indexOf('--disallowedTools') + 4)).toEqual(['--disallowedTools', 'Agent', 'mcp__*', 'mcp__files__*']);
    expect(() => parse('name: x\nroles: [{id: a, prompt: "builtin:ask", disallowed_tools: ["*"]}]\n')).toThrow(/must be a tool name/);
  });

  it('adds the activity hooks to a Claude role only when the workload asks for them', () => {
    const w = parse(TEAM.replace('root: .', 'root: .\nactivity_hooks: true'));
    expect(parse(TEAM).activityHooks).toBe(false);
    expect(w.activityHooks).toBe(true);
    const argv = launchArgv(w, w.roles.find((r) => r.id === 'ask')!, {});
    expect(argv).toHaveLength(14);
    expect(argv[12]).toBe('--settings');
    const settings = JSON.parse(argv[13]);
    expect(Object.keys(settings)).toEqual(['hooks']); // nothing but hooks: permissions and tools stay as the role says
    expect(settings.hooks.UserPromptSubmit[0].hooks[0].command).toMatch(/runner\/activity-hook\.sh' prompt$/);
    expect(launchArgv(w, w.roles.find((r) => r.id === 'sh')!, { SHELL: '/bin/sh' })).toHaveLength(3);
    expect(() => parse('name: x\nactivity_hooks: maybe\nroles: [{id: a, kind: shell}]\n')).toThrow(/:2: activity_hooks must be true or false/);
  });

  it('names the file and line of a mistake', () => {
    expect(() => parse('name: x\nroles:\n  - id: a\n    kind: robot\n')).toThrow(/workload\.yaml:4: roles\[0\]\.kind must be one of: claude, shell/);
    expect(() => parse('name: x\nrolez: []\n')).toThrow(/:2: rolez is not a known key/);
    expect(() => parse('name: "bad name"\nroles: [{id: a, kind: shell}]\n')).toThrow(/:1: name must be an id/);
    expect(() => parse('name: x\nroles: []\n')).toThrow(/roles must be a non-empty list/);
    expect(() => parse('name: x\nroles:\n  - {id: a, prompt: "builtin:nope"}\n')).toThrow(/not in the role library/);
    expect(() => parse('name: x\nroles:\n  - {id: a, kind: shell}\n  - {id: a, kind: shell}\n')).toThrow(/twice/);
    expect(() => parse('name: x\nboard: {file: ../q.jsonl}\nroles: [{id: a, kind: shell}]\n')).toThrow(/inside root/);
    expect(() => parse('name: x\nroles:\n  - {id: a, kind: shell, tools: [Read]}\n')).toThrow(/does not apply to a shell role/);
    expect(() => parse('name: x\nroles:\n  - {id: a, prompt: "builtin:ask", permission_mode: plan}\n  - {id: b, prompt: "builtin:ask"}\n'))
      .toThrow(/mixes permission modes/);
    expect(() => parse('name: x\nroles:\n  - {id: w, prompt: "builtin:worker", fronts: [a], default_up: [b]}\n')).toThrow(/not one of this role's fronts/);
  });

  it('refuses an unknown template variable', () => {
    expect(render('a {{x}} b', { x: '1' })).toBe('a 1 b');
    expect(() => render('{{nope}}', { x: '1' }, 'here')).toThrow(/here: unknown template variable\(s\) \{\{nope\}\}/);
  });
});

describe('repository hygiene', () => {
  it('carries no host path in shipped code', () => {
    const bad: string[] = [];
    const walk = (dir: string): void => {
      for (const name of readdirSync(dir)) {
        if (['node_modules', 'dist', 'reference', 'mockups', '.git'].includes(name)) continue;
        const full = join(dir, name);
        if (statSync(full).isDirectory()) walk(full);
        else if (/\.(ts|tsx|sh|yaml|json|conf|css|html)$/.test(name) || name === 'wrk') {
          if (name === 'package-lock.json') continue;
          if (/(\/home\/[a-z]|\/data\/proj|\/proj\/myGits)/.test(readFileSync(full, 'utf8'))) bad.push(full);
        }
      }
    };
    walk(REPO);
    expect(bad.filter((f) => !f.endsWith('spec.test.ts'))).toEqual([]);
  });
});
