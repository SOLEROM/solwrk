import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { boardView } from '../backend/src/files.js';
import { buildFlow } from '../shared/src/flow.js';
import type { FlowEdge } from '../shared/src/protocol.js';
import { loadWorkload, parseWorkload } from '../shared/src/spec.js';
import { REPO, TEAM } from './helpers.js';

const load = (name: string) => loadWorkload(join(REPO, 'workloads', name, 'workload.yaml'));
const none = { rows: [], boardChanged: null, folders: {} };
const find = (edges: FlowEdge[], kind: string, a: string, b: string): FlowEdge | undefined =>
  edges.find((e) => e.kind === kind && ((e.from === a && e.to === b) || (e.from === b && e.to === a)));

describe('the flow of a workload', () => {
  it('reads the links of the demo team from its own prompts', () => {
    const flow = buildFlow(load('demo'), none);
    expect(flow.nodes.map((n) => `${n.col}:${n.id}`).sort()).toEqual(
      ['0:role:recon', '0:role:sh', '0:you', '1:board', '1:role:mgr', '2:role:worker', '3:folder:findings', '3:folder:reports']);
    // the manager's prompt names the worker in plain text, the worker's names the manager: one two-way link
    expect(find(flow.edges, 'message', 'role:mgr', 'role:worker')?.both).toBe(true);
    expect(flow.edges.filter((e) => e.kind === 'message')).toHaveLength(1);
    // the manager keeps the board; on a fenced board the worker records its own result (`wrk complete`)
    expect(find(flow.edges, 'ledger', 'role:mgr', 'board')?.both).toBe(true);
    expect(find(flow.edges, 'ledger', 'role:worker', 'board')?.both).toBe(false);
    expect(find(flow.edges, 'files', 'role:worker', 'folder:findings')).toBeDefined();
    expect(find(flow.edges, 'files', 'role:mgr', 'folder:reports')).toBeDefined();
    expect(find(flow.edges, 'files', 'role:worker', 'folder:reports')).toBeUndefined();
    // you type to the manager and in the shell, not to the worker
    expect(flow.edges.filter((e) => e.kind === 'types').map((e) => e.to).sort()).toEqual(['role:mgr', 'role:recon', 'role:sh']);
  });

  it('does not mistake a name inside another name, or a plain word, for a link', () => {
    const flow = buildFlow(load('docs-km'), none);
    const workers = flow.nodes.filter((n) => n.sub.startsWith('front:')).map((n) => n.id);
    expect(workers).toEqual(['role:wrk-guides', 'role:wrk-api-docs']);
    for (const w of workers) expect(find(flow.edges, 'message', 'role:mgr', w)?.both).toBe(true);
    expect(find(flow.edges, 'message', 'role:wrk-guides', 'role:wrk-api-docs')).toBeUndefined();
    expect(find(flow.edges, 'mention', 'role:wrk-guides', 'role:wrk-api-docs')).toBeUndefined();
    // a worker is told the scribe's name but shown no message to it: a weaker link
    expect(find(flow.edges, 'mention', 'role:wrk-guides', 'role:scribe')).toBeDefined();
    expect(find(flow.edges, 'message', 'role:wrk-guides', 'role:scribe')).toBeUndefined();
    expect(find(flow.edges, 'message', 'role:mgr', 'role:scribe')?.both).toBe(true);
    // the workers are dispatched by the manager: you do not type to them
    expect(flow.edges.filter((e) => e.kind === 'types').map((e) => e.to).sort()).toEqual(['role:mgr', 'role:sh']);
    // no pair has two links
    const pairs = flow.edges.map((e) => [e.from, e.to].sort().join('|') + (e.kind === 'mention' ? 'message' : e.kind));
    expect(new Set(pairs).size).toBe(pairs.length);
    // the manager's prompt speaks of "findings" but is never pointed at the folder
    expect(find(flow.edges, 'files', 'role:mgr', 'folder:findings')).toBeUndefined();
    expect(find(flow.edges, 'files', 'role:scribe', 'folder:findings')).toBeDefined();
  });

  it('shows the tasks a role has in hand and what the stores hold', () => {
    const rows = [
      { id: 't1', status: 'claimed', owner: 'demo-worker' },
      { id: 't2', status: 'done', owner: 'demo-worker' },
      { id: 't3', status: 'open' },
    ];
    const flow = buildFlow(load('demo'), { rows, boardChanged: 5, folders: { findings: { files: 2, changed: 9 } } });
    const node = (id: string) => flow.nodes.find((n) => n.id === id)!;
    expect(node('role:worker').tasks).toEqual([{ id: 't1', status: 'claimed' }]);
    expect(node('role:worker').counts).toEqual({ done: 1 });
    expect(node('board').counts).toEqual({ claimed: 1, done: 1, open: 1 });
    expect(node('board').changed).toBe(5);
    expect(node('folder:findings')).toMatchObject({ files: 2, changed: 9 });
    expect(node('folder:reports')).toMatchObject({ files: 0, changed: null });
  });

  it('adds the Claude roles of the other workloads of a workspace group', () => {
    const one = parseWorkload(TEAM.replace('name: demo', 'name: one\nbase: grp'), '/nowhere/one.yaml');
    const two = parseWorkload(TEAM.replace('name: demo', 'name: two\nbase: grp\nname_prefix: t-'), '/nowhere/two.yaml');
    const solo = buildFlow(one, none);
    expect(solo.nodes.some((n) => n.id.startsWith('sib:'))).toBe(false);
    const flow = buildFlow(one, none, [two]);
    expect(flow.workload).toBe('one');
    const sibs = flow.nodes.filter((n) => n.id.startsWith('sib:'));
    // the agents only, not the shells, in their own column and named after their workload
    expect(sibs.map((n) => n.id)).toEqual(['sib:two:mgr', 'sib:two:ask', 'sib:two:wrk-alpha', 'sib:two:wrk-beta']);
    expect(sibs.every((n) => n.col === 4 && n.sub === 'two' && n.kind === 'agent')).toBe(true);
    expect(sibs[0].label).toBe('t-mgr');
    // the sibling's manager writes the board of this workload
    expect(find(flow.edges, 'ledger', 'sib:two:mgr', 'board')).toBeDefined();
    // every edge ends at a node that exists
    const ids = new Set(flow.nodes.map((n) => n.id));
    expect(flow.edges.every((e) => ids.has(e.from) && ids.has(e.to))).toBe(true);
  });

  it('calls a board shared only with the siblings that point at the same ledger file', () => {
    const at = (name: string, file: string, yaml = TEAM) => parseWorkload(yaml.replace('name: demo', `name: ${name}\nbase: grp`), file);
    const one = at('one', '/nowhere/one.yaml');
    const same = at('two', '/nowhere/two.yaml');
    const elsewhere = at('three', '/elsewhere/three.yaml');
    const other = at('four', '/nowhere/four.yaml', TEAM.replace('queue.jsonl', 'other.jsonl'));
    expect(boardView(one).group).toEqual(['one']);
    expect(boardView(one, [same, elsewhere, other]).group).toEqual(['one', 'two']);
  });
});
