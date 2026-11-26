import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildFlow } from '../shared/src/flow.js';
import type { FlowEdge } from '../shared/src/protocol.js';
import { loadWorkload } from '../shared/src/spec.js';
import { REPO } from './helpers.js';

const load = (name: string) => loadWorkload(join(REPO, 'workloads', name, 'workload.yaml'));
const none = { rows: [], boardChanged: null, folders: {} };
const find = (edges: FlowEdge[], kind: string, a: string, b: string): FlowEdge | undefined =>
  edges.find((e) => e.kind === kind && ((e.from === a && e.to === b) || (e.from === b && e.to === a)));

describe('the flow of a workload', () => {
  it('reads the links of the demo team from its own prompts', () => {
    const flow = buildFlow(load('demo'), none);
    expect(flow.nodes.map((n) => `${n.col}:${n.id}`).sort()).toEqual(
      ['0:role:sh', '0:you', '1:board', '1:role:mgr', '2:role:worker', '3:folder:findings', '3:folder:reports']);
    // the manager's prompt names the worker in plain text, the worker's names the manager: one two-way link
    expect(find(flow.edges, 'message', 'role:mgr', 'role:worker')?.both).toBe(true);
    expect(flow.edges.filter((e) => e.kind === 'message')).toHaveLength(1);
    // only the manager keeps the board
    expect(find(flow.edges, 'ledger', 'role:mgr', 'board')?.both).toBe(true);
    expect(find(flow.edges, 'ledger', 'role:worker', 'board')).toBeUndefined();
    expect(find(flow.edges, 'files', 'role:worker', 'folder:findings')).toBeDefined();
    expect(find(flow.edges, 'files', 'role:mgr', 'folder:reports')).toBeDefined();
    expect(find(flow.edges, 'files', 'role:worker', 'folder:reports')).toBeUndefined();
    // you type to the manager and in the shell, not to the worker
    expect(flow.edges.filter((e) => e.kind === 'types').map((e) => e.to).sort()).toEqual(['role:mgr', 'role:sh']);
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
});
