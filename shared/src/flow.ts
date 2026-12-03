// The flow of a workload: who can message whom, who keeps the board, who uses which state
// folder. solWrk does not carry the agents' messages (they use Claude's SendMessage), so
// the links are read from what each role is told: its rendered prompt and boot turn. The
// live part comes from the board (who owns which task) and the folders (what changed).
import type { Row } from './board.js';
import type { FlowEdge, FlowEdgeKind, FlowNode, FlowView } from './protocol.js';
import { renderRole, type RoleSpec, type Workload } from './spec.js';

/** The `wrk` commands that append to the board: `wrk task`, and the operations of a fenced board. Read from a prompt: inferred, not observed. */
const WRITES_BOARD = /\bwrk (task|claim|complete|fail|release|cancel|reopen)\b/;

export interface FolderStat { files: number; changed: number | null }
export interface FlowFacts {
  rows: Row[];
  boardChanged: number | null;
  folders: Record<string, FolderStat>;
}

const HUMAN = 'you';
const BOARD = 'board';
const roleNode = (id: string): string => `role:${id}`;
const folderNode = (key: string): string => `folder:${key}`;

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** `name` as a whole word: `mgr` is not found inside `demo-mgr`. */
const names = (text: string, name: string): boolean =>
  new RegExp(`(^|[^A-Za-z0-9_-])${escape(name)}($|[^A-Za-z0-9_-])`).test(text);
/** A folder is named as a path (`findings/…`) or in backticks, so the plain word "findings" does not count. */
const usesPath = (text: string, rel: string): boolean =>
  new RegExp(`(^|[^A-Za-z0-9_./-])(\\./)?${escape(rel)}(/|\`)`).test(text);
const WRITING_TOOL = /^(Write|Edit|MultiEdit|NotebookEdit|Bash)(\(|$)/;
const canWrite = (role: RoleSpec): boolean => role.tools.some((t) => WRITING_TOOL.test(t));

function told(workload: Workload, role: RoleSpec): string {
  try {
    const { prompt, boot } = renderRole(workload, role);
    return `${prompt}\n${boot ?? ''}`;
  } catch {
    return '';
  }
}

export function buildFlow(workload: Workload, facts: FlowFacts, siblings: Workload[] = []): FlowView {
  const agents = workload.roles.filter((r) => r.kind === 'claude');
  const shells = workload.roles.filter((r) => r.kind !== 'claude');
  const text = new Map(agents.map((r) => [r.id, told(workload, r)]));
  const edges: FlowEdge[] = [];
  /** One link per pair and kind; the second direction turns it into a two-way link. */
  const link = (from: string, to: string, kind: FlowEdgeKind, why: string): void => {
    const back = edges.find((e) => e.kind === kind && e.from === to && e.to === from);
    if (back) {
      if (!back.both) Object.assign(back, { both: true, why: `${back.why}\n${why}` });
      return;
    }
    if (!edges.some((e) => e.kind === kind && e.from === from && e.to === to)) edges.push({ from, to, kind, both: false, why });
  };

  // Messages. A prompt that shows `SendMessage(to="<peer>")` makes a message link; a peer that
  // is only named makes a weaker "knows of" link. A pair has one link: the stronger kind, and
  // two-way as soon as each side names the other.
  const incoming = new Set<string>();
  const refers = (a: RoleSpec, b: RoleSpec): 'sends' | 'names' | null => {
    const t = text.get(a.id) ?? '';
    if (!names(t, b.name)) return null;
    return new RegExp(`\\bto\\s*[=:]\\s*["'\`]?${escape(b.name)}($|[^A-Za-z0-9_-])`).test(t) ? 'sends' : 'names';
  };
  agents.forEach((a, i) => {
    for (const b of agents.slice(i + 1)) {
      const ab = refers(a, b);
      const ba = refers(b, a);
      if (!ab && !ba) continue;
      const sends = ab === 'sends' || ba === 'sends';
      const [from, to] = ab ? [a, b] : [b, a];
      const say = (x: RoleSpec, y: RoleSpec, how: 'sends' | 'names' | null): string[] =>
        how === 'sends' ? [`${x.name}'s prompt shows a SendMessage to ${y.name}`] : how === 'names' ? [`${x.name}'s prompt names ${y.name}`] : [];
      edges.push({
        from: roleNode(from.id), to: roleNode(to.id), kind: sends ? 'message' : 'mention', both: Boolean(ab && ba),
        why: [...say(a, b, ab), ...say(b, a, ba)].join('\n'),
      });
      if (sends) {
        if (ab) incoming.add(b.id);
        if (ba) incoming.add(a.id);
      }
    }
  });

  // The board: `wrk task` and the operations of a fenced board append rows, `wrk status` and `wrk next` read them.
  if (workload.board) {
    for (const a of agents) {
      const t = text.get(a.id) ?? '';
      if (WRITES_BOARD.test(t)) link(roleNode(a.id), BOARD, 'ledger', `${a.name} appends rows with \`wrk\``);
      if (/\bwrk (status|next)\b/.test(t) || usesPath(t, workload.board.rel)) link(BOARD, roleNode(a.id), 'ledger', `${a.name} reads the board`);
    }
  }

  // State folders: a role that names the folder uses it; without a writing tool it can only read.
  for (const [key, folder] of Object.entries(workload.state)) {
    for (const a of agents) {
      if (!usesPath(text.get(a.id) ?? '', folder.rel)) continue;
      if (canWrite(a)) edges.push({ from: roleNode(a.id), to: folderNode(key), kind: 'files', both: true, why: `${a.name} is pointed at ${folder.rel}/ and has tools that write` });
      else edges.push({ from: folderNode(key), to: roleNode(a.id), kind: 'files', both: false, why: `${a.name} is pointed at ${folder.rel}/ and has no tool that writes` });
    }
  }

  // You: the pinned roles, the library's `mgr` and `ask` (the two you talk to), and every agent
  // that is in no message link as the one addressed. And the shells.
  const entry = new Set(agents.filter((r) => r.pin || r.base === 'mgr' || r.base === 'ask' || !incoming.has(r.id)).map((r) => r.id));
  for (const id of entry) link(HUMAN, roleNode(id), 'types', 'you type in this pane');
  for (const s of shells) link(HUMAN, roleNode(s.id), 'types', 'a shell: you type in this pane');

  const blank = { tasks: [], counts: {}, files: 0, changed: null, ref: null };
  const inHand = (status: unknown): boolean => status !== 'done' && status !== 'dropped' && status !== 'open';
  const owned = (role: RoleSpec): { id: string; status: string }[] =>
    facts.rows
      .filter((r) => (r.owner === role.name || r.owner === role.id) && inHand(r.status))
      .map((r) => ({ id: r.id, status: String(r.status ?? '') }));
  const done = (role: RoleSpec): Record<string, number> => {
    const n = facts.rows.filter((r) => (r.owner === role.name || r.owner === role.id) && r.status === 'done').length;
    return n > 0 ? { done: n } : {};
  };

  const nodes: FlowNode[] = [{ ...blank, id: HUMAN, kind: 'human', label: 'you', sub: 'in the terminals', col: 0 }];
  for (const s of shells) nodes.push({ ...blank, id: roleNode(s.id), kind: 'shell', label: s.id, sub: 'shell', col: 0, ref: s.id });
  for (const a of agents) {
    nodes.push({
      ...blank, id: roleNode(a.id), kind: 'agent', label: a.name, sub: a.front ? `front: ${a.front}` : a.base,
      col: entry.has(a.id) ? 1 : 2, ref: a.id, tasks: owned(a), counts: done(a),
    });
  }
  if (workload.board) {
    const counts: Record<string, number> = {};
    for (const r of facts.rows) counts[String(r.status ?? '?')] = (counts[String(r.status ?? '?')] ?? 0) + 1;
    nodes.push({ ...blank, id: BOARD, kind: 'board', label: 'board', sub: workload.board.rel, col: 1, counts, changed: facts.boardChanged });
  }
  for (const [key, folder] of Object.entries(workload.state)) {
    const stat = facts.folders[key] ?? { files: 0, changed: null };
    nodes.push({ ...blank, id: folderNode(key), kind: 'folder', label: key, sub: `${folder.rel}/`, col: 3, ref: key, files: stat.files, changed: stat.changed });
  }
  // Sibling workloads in the same workspace group: show their roles as a column to the right,
  // with links to the shared board and state folders they also use.
  for (const sib of siblings) {
    const sibAgents = sib.roles.filter((r) => r.kind === 'claude');
    const sibText = new Map(sibAgents.map((r) => [r.id, told(sib, r)]));
    for (const a of sibAgents) {
      const nid = `sib:${sib.name}:${a.id}`;
      nodes.push({ ...blank, id: nid, kind: 'agent', label: `${a.name}`, sub: `${sib.name}`, col: 4, ref: null, tasks: owned(a), counts: done(a) });
      if (workload.board) {
        const t = sibText.get(a.id) ?? '';
        if (WRITES_BOARD.test(t)) link(nid, BOARD, 'ledger', `${a.name} (${sib.name}) appends rows with \`wrk\``);
        if (/\bwrk (status|next)\b/.test(t) || usesPath(t, workload.board.rel)) link(BOARD, nid, 'ledger', `${a.name} (${sib.name}) reads the board`);
      }
      for (const [key, folder] of Object.entries(workload.state)) {
        if (!usesPath(sibText.get(a.id) ?? '', folder.rel)) continue;
        if (canWrite(a)) edges.push({ from: nid, to: folderNode(key), kind: 'files', both: true, why: `${a.name} (${sib.name}) is pointed at ${folder.rel}/ and has tools that write` });
        else edges.push({ from: folderNode(key), to: nid, kind: 'files', both: false, why: `${a.name} (${sib.name}) is pointed at ${folder.rel}/ and has no tool that writes` });
      }
    }
  }

  return { workload: workload.name, nodes, edges };
}
