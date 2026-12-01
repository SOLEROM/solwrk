// The flow view: one diagram of a workload. Who messages whom, who keeps the board, who
// uses which state folder, and where you come in. The links come from the backend (read
// from each role's prompt); the state of the roles comes from the live snapshot.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FlowEdge, FlowNode, FlowView, RoleView } from '../../shared/src/protocol.js';
import { api } from './api.js';
import { openBoard, openFiles, openTerminal } from './dock.js';
import { CHANGED, useStore } from './store.js';

const W = 200;
const H = 74;
const GAP_X = 120;
const GAP_Y = 24;
const PAD = 24;
const PAD_LEFT = 70; // room for the links that bow out on the left of the first column
const FRESH_MS = 20_000; // a store that changed this recently is drawn as "just written"

const KINDS: { kind: FlowEdge['kind']; label: string; hint: string }[] = [
  { kind: 'message', label: 'message', hint: 'SendMessage between agents; it wakes the receiver' },
  { kind: 'mention', label: 'knows of', hint: 'the prompt names the peer, but shows no message to it' },
  { kind: 'ledger', label: 'board', hint: 'rows appended with `wrk task`, read with `wrk status` and `wrk next`' },
  { kind: 'files', label: 'files', hint: 'a state folder the role is pointed at' },
  { kind: 'types', label: 'you type', hint: 'you, in the terminal panel of that role' },
];

interface Box extends FlowNode { x: number; y: number }
interface Line { edge: FlowEdge; key: string; d: string; toB: boolean; toA: boolean; mid: { x: number; y: number } }

const clip = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

function ago(ms: number | null, now: number): string {
  if (ms === null) return 'nothing yet';
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return 'changed just now';
  if (s < 3600) return `changed ${Math.round(s / 60)} min ago`;
  if (s < 86_400) return `changed ${Math.round(s / 3600)} h ago`;
  return `changed ${Math.round(s / 86_400)} d ago`;
}

/** Columns left to right, each centred on the tallest; empty columns take no room. */
function place(nodes: FlowNode[]): { boxes: Map<string, Box>; width: number; height: number } {
  const rank = (n: FlowNode): number => (n.kind === 'human' ? 0 : n.kind === 'board' ? 2 : 1);
  const cols = [...new Set(nodes.map((n) => n.col))].sort((a, b) => a - b)
    .map((c) => nodes.filter((n) => n.col === c).sort((a, b) => rank(a) - rank(b)));
  const tall = Math.max(1, ...cols.map((c) => c.length));
  const height = PAD * 2 + tall * H + (tall - 1) * GAP_Y;
  const boxes = new Map<string, Box>();
  cols.forEach((col, i) => {
    const own = col.length * H + (col.length - 1) * GAP_Y;
    col.forEach((n, j) => boxes.set(n.id, { ...n, x: PAD_LEFT + i * (W + GAP_X), y: (height - own) / 2 + j * (H + GAP_Y) }));
  });
  return { boxes, width: PAD_LEFT + PAD + cols.length * W + Math.max(0, cols.length - 1) * GAP_X, height };
}

/** Curves between the boxes. Links that share a side of a box are spread along it. */
function route(edges: FlowEdge[], boxes: Map<string, Box>): Line[] {
  const drawn = edges.flatMap((edge) => {
    const from = boxes.get(edge.from);
    const to = boxes.get(edge.to);
    if (!from || !to) return [];
    const swap = from.x > to.x || (from.x === to.x && from.y > to.y);
    const a = swap ? to : from;
    const b = swap ? from : to;
    return [{ edge, a, b, same: a.x === b.x, toB: edge.both || !swap, toA: edge.both || swap }];
  });
  // A port is one end of a link on one side of a box: L or R.
  const sides = new Map<string, { other: number; set: (y: number) => void }[]>();
  const port = (box: Box, side: 'L' | 'R', other: number, set: (y: number) => void): void => {
    const key = `${box.id}|${side}`;
    sides.set(key, [...(sides.get(key) ?? []), { other, set }]);
  };
  const ends = drawn.map((l) => {
    const end = { ya: 0, yb: 0 };
    port(l.a, l.same ? 'L' : 'R', l.b.y, (y) => (end.ya = y));
    port(l.b, 'L', l.a.y, (y) => (end.yb = y));
    return end;
  });
  for (const [key, list] of sides) {
    const box = boxes.get(key.split('|')[0])!;
    list.sort((p, q) => p.other - q.other).forEach((p, i) => p.set(box.y + (H * (i + 1)) / (list.length + 1)));
  }
  return drawn.map((l, i) => {
    const { ya, yb } = ends[i];
    const key = `${l.edge.kind}:${l.edge.from}>${l.edge.to}`;
    if (l.same) { // both on the left side of one column: bow out to the left
      const x = l.a.x;
      const bow = 34 + Math.min(40, Math.abs(yb - ya) / 6);
      return { edge: l.edge, key, toA: l.toA, toB: l.toB, d: `M${x},${ya} C${x - bow},${ya} ${x - bow},${yb} ${x},${yb}`, mid: { x: x - bow * 0.75, y: (ya + yb) / 2 } };
    }
    const x1 = l.a.x + W;
    const x2 = l.b.x;
    const bend = (x2 - x1) / 2;
    return { edge: l.edge, key, toA: l.toA, toB: l.toB, d: `M${x1},${ya} C${x1 + bend},${ya} ${x2 - bend},${yb} ${x2},${yb}`, mid: { x: (x1 + x2) / 2, y: (ya + yb) / 2 } };
  });
}

/** In a turn (told by Claude's hooks), or printing right now (read from the terminal). */
const inTurn = (role: RoleView | undefined): boolean => role?.runtime === 'up' && (role.activity === 'working' || role.activity === 'active');

export function FlowPanel({ workload }: { workload: string }): React.ReactElement {
  const [flow, setFlow] = useState<FlowView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const [zoom, setZoom] = useState(1);
  const view = useStore((s) => s.snapshot?.workloads.find((w) => w.id === workload));
  // The roles as written in the file: a change of them means the links may have changed.
  const shape = view ? `${view.file}|${view.roles.map((r) => r.id).join(',')}` : '';

  const asked = useRef(0);
  const reload = useCallback(() => {
    const mine = ++asked.current; // an older answer must not replace a newer one
    api.get<FlowView>(`/api/workloads/${workload}/flow`).then(
      (f) => { if (mine === asked.current) { setFlow(f); setError(null); setNow(Date.now()); } },
      (e: Error) => { if (mine === asked.current) setError(e.message); },
    );
  }, [workload]);
  useEffect(reload, [reload, shape]);
  useEffect(() => {
    let soon = 0;
    const on = (event: Event): void => {
      if ((event as CustomEvent<{ workload: string }>).detail.workload !== workload) return;
      window.clearTimeout(soon); // a burst of file changes is one reload
      soon = window.setTimeout(reload, 300);
    };
    window.addEventListener(CHANGED, on);
    const tick = window.setInterval(() => setNow(Date.now()), 5000);
    return () => { window.removeEventListener(CHANGED, on); window.clearInterval(tick); window.clearTimeout(soon); };
  }, [workload, reload]);

  const drawing = useMemo(() => {
    if (!flow) return null;
    const placed = place(flow.nodes);
    return { ...placed, lines: route(flow.edges, placed.boxes) };
  }, [flow]);

  if (error) return <div className="info-panel"><div className="note bad">{error}</div></div>;
  if (!flow || !drawing) return <div className="info-panel"><div className="note">loading…</div></div>;

  const roles = new Map<string, RoleView>((view?.roles ?? []).map((r) => [r.id, r]));
  const roleOf = (n: FlowNode): RoleView | undefined => (n.ref && (n.kind === 'agent' || n.kind === 'shell') ? roles.get(n.ref) : undefined);
  const keepers = new Set(flow.edges.filter((e) => e.kind === 'ledger' && e.to === 'board' || e.kind === 'ledger' && e.both).map((e) => (e.to === 'board' ? e.from : e.to)));
  const busy = new Set(flow.nodes.filter((n) => n.tasks.some((t) => t.status === 'claimed')).map((n) => n.id));
  const fresh = (n: FlowNode | undefined): boolean => !!n && n.changed !== null && now - n.changed < FRESH_MS;
  const byId = new Map(flow.nodes.map((n) => [n.id, n]));
  /** A link that carries something now: a dispatch that is in hand, or a store just written. */
  const live = (e: FlowEdge): boolean => {
    if (e.kind === 'message') return (busy.has(e.to) && keepers.has(e.from)) || (busy.has(e.from) && keepers.has(e.to));
    if (e.kind === 'types' || e.kind === 'mention') return false;
    return fresh(byId.get(e.from)) || fresh(byId.get(e.to));
  };
  const waiting = new Set(flow.nodes.filter((n) => roleOf(n)?.attention).map((n) => n.id));
  const touches = (e: FlowEdge): boolean => hover === null || e.from === hover || e.to === hover;
  const near = (id: string): boolean => hover === null || id === hover || flow.edges.some((e) => (e.from === hover && e.to === id) || (e.to === hover && e.from === id));

  const open = (n: FlowNode): void => {
    const beside = { ref: `flow:${workload}`, direction: 'right' as const };
    const role = roleOf(n);
    if (role) openTerminal(role.terminalId, role.id, beside);
    else if (n.kind === 'board') openBoard(workload, beside);
    else if (n.kind === 'folder' && n.ref) openFiles(workload, n.ref, beside);
  };

  const third = (n: FlowNode): React.ReactNode => {
    const role = roleOf(n);
    if (n.kind === 'human') return <tspan className="dim">watch, steer, approve</tspan>;
    if (n.kind === 'board') {
      const parts = Object.entries(n.counts);
      return parts.length === 0 ? <tspan className="dim">no task yet</tspan>
        : parts.map(([s, c], i) => <tspan key={s} className={`fs-${s}`}>{i ? ' · ' : ''}{c} {s}</tspan>);
    }
    if (n.kind === 'folder') return <tspan className="dim">{n.files} file{n.files === 1 ? '' : 's'} · {ago(n.changed, now)}</tspan>;
    if (role?.attention) return <tspan className="fs-needs">needs you: {clip(role.attention, 24)}</tspan>;
    if (role?.failure) return <tspan className="fs-failed">API error: {clip(role.failure.replace(/^stopped on an API error \(([^)]*)\).*$/, '$1'), 24)}</tspan>;
    const state = !role ? 'not in the file' : role.runtime === 'up' ? (role.activity === 'unknown' ? 'up' : role.activity) : role.runtime === 'exited' ? 'exited' : 'not started';
    return (
      <>
        <tspan className={inTurn(role) ? 'fs-done' : 'dim'}>{state}</tspan>
        {n.tasks.slice(0, 2).map((t) => <tspan key={t.id} className={`fs-${t.status}`}> · {clip(t.id, 8)} {t.status}</tspan>)}
        {n.tasks.length > 2 && <tspan className="dim"> +{n.tasks.length - 2}</tspan>}
        {n.tasks.length === 0 && n.counts.done ? <tspan className="dim"> · {n.counts.done} done</tspan> : null}
      </>
    );
  };

  return (
    <div className="info-panel flow">
      <div className="info-head">
        <span className="path">flow · {workload}</span>
        <span className="tag">read-only</span>
        {KINDS.filter((k) => flow.edges.some((e) => e.kind === k.kind)).map((k) => (
          <span key={k.kind} className="flow-key" title={k.hint}><svg width="26" height="8" aria-hidden="true"><line x1="0" y1="4" x2="26" y2="4" className={`flow-edge k-${k.kind}`} /></svg>{k.label}</span>
        ))}
        {waiting.size > 0 && <span className="needs-badge" role="status">{waiting.size} need{waiting.size > 1 ? '' : 's'} you</span>}
        <span className="flow-key" title="A dispatch that is in hand on the board, or a board or folder written in the last seconds"><svg width="26" height="8" aria-hidden="true"><line x1="0" y1="4" x2="26" y2="4" className="flow-edge k-message live" /></svg>in use now</span>
        <span className="flow-zoom">
          <button title="Zoom out" onClick={() => setZoom((z) => Math.max(0.3, +(z - 0.1).toFixed(1)))}>−</button>
          <button title="Reset zoom" className="flow-zoom-pct" onClick={() => setZoom(1)}>{Math.round(zoom * 100)}%</button>
          <button title="Zoom in" onClick={() => setZoom((z) => Math.min(3, +(z + 0.1).toFixed(1)))}>+</button>
        </span>
      </div>
      <svg className="flow-map" viewBox={`0 0 ${drawing.width} ${drawing.height}`} style={{ minWidth: drawing.width * 0.8 * zoom, maxWidth: drawing.width * 1.4 * zoom }} role="img" aria-label={`How the roles of ${workload} exchange messages and data`}>
        <defs>
          {KINDS.map((k) => (
            <marker key={k.kind} id={`flow-arrow-${k.kind}`} className={`flow-arrow k-${k.kind}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M0,1 L10,5 L0,9 z" />
            </marker>
          ))}
        </defs>
        {drawing.lines.map((l) => (
          <g key={l.key} className={touches(l.edge) ? '' : 'faded'}>
            <path d={l.d} className={`flow-edge k-${l.edge.kind} ${live(l.edge) ? 'live' : ''} ${l.edge.kind === 'types' && waiting.has(l.edge.to) ? 'needs' : ''}`}
              markerEnd={l.toB ? `url(#flow-arrow-${l.edge.kind})` : undefined} markerStart={l.toA ? `url(#flow-arrow-${l.edge.kind})` : undefined} />
            <path d={l.d} className="flow-hit"><title>{l.edge.why}</title></path>
          </g>
        ))}
        {[...drawing.boxes.values()].map((n) => {
          const role = roleOf(n);
          const can = n.kind !== 'human';
          return (
            <g key={n.id} transform={`translate(${n.x},${n.y})`} className={`flow-node n-${n.kind} ${near(n.id) ? '' : 'faded'} ${can ? 'can' : ''} ${inTurn(role) ? 'working' : ''} ${fresh(n) ? 'fresh' : ''} ${role?.attention ? 'needs' : ''}`}
              onMouseEnter={() => setHover(n.id)} onMouseLeave={() => setHover(null)} onClick={() => open(n)}
              tabIndex={can ? 0 : undefined} role={can ? 'button' : undefined}
              onKeyDown={(e) => { if (can && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); open(n); } }}>
              <title>{n.kind === 'human' ? 'You: you type in the terminal panels' : role?.attention ? `${n.label} is waiting for you: ${role.attention}\nClick to open its panel` : role?.failure ? `${n.label} ${role.failure}\nThe manager was told and decides. Click to open its panel` : `${n.label}: click to open its panel`}</title>
              <rect width={W} height={H} rx={n.kind === 'agent' || n.kind === 'shell' ? 8 : n.kind === 'human' ? 37 : 2} />
              {role && <circle cx={16} cy={21} r={4.5} className={`fdot ${role.runtime}`} />}
              <text x={role ? 28 : 14} y={25} className="t1">{clip(n.label, 22)}</text>
              <text x={14} y={43} className="t2">{clip(n.sub, 30)}</text>
              <text x={14} y={61} className="t3">{third(n)}</text>
            </g>
          );
        })}
      </svg>
      <div className="flow-note">
        The links are read from what each role is told (its prompt and boot turn) and from its tools. The agents exchange
        messages through Claude itself, so solWrk does not see a single message: a link marked "in use now" is a task the
        board shows as claimed, or a board or folder that was written a moment ago. Click a box to open its panel.
      </div>
      <details className="flow-list">
        <summary>{flow.edges.length} link{flow.edges.length === 1 ? '' : 's'}, and why each is drawn</summary>
        <table className="board">
          <tbody>
            {flow.edges.map((e) => (
              <tr key={`${e.kind}:${e.from}>${e.to}`}>
                <td>{byId.get(e.from)?.label} {e.both ? '⇄' : '→'} {byId.get(e.to)?.label}</td>
                <td>{KINDS.find((k) => k.kind === e.kind)?.label}</td>
                <td>{e.why.split('\n').join('; ')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}
