#!/usr/bin/env python3
"""Generate the three solWrk mockup pages (imaginary screens, not a real build)."""
from pathlib import Path

HERE = Path(__file__).parent

def top(sessions="6 of 7 roles up"):
    return f'''<div class="top"><span class="logo">sol<b>Wrk</b></span>
<span class="crumb">orchard-platform / <b>orchard</b></span><span class="sp"></span>
<span class="pill"><span class="dot up"></span>tmux socket: solwrk</span>
<span class="pill">{sessions}</span><span class="pill">127.0.0.1:6009 · signed in</span></div>'''

def row(name, rt, act=None, cls="", eye="●", lvl=""):
    a = {"w": '<span class="act w">working</span>', "i": '<span class="act i">idle</span>',
         "a": '<span class="act a">needs you</span>', None: ""}[act]
    return (f'<div class="row {lvl} {cls}"><span class="dot {rt}"></span>'
            f'<span class="nm">{name}</span>{a}<span class="eye">{eye}</span></div>')

def side(sel, states, eyes, knowledge=False):
    r = ['<div class="side"><div class="sh">Workloads</div>',
         '<div class="row l0"><span class="car">▾</span><span class="nm">orchard</span></div>']
    for name, (rt, act) in states.items():
        r.append(row(name, rt, act, ("sel " if name == sel else "") + ("off" if rt == "mi" else ""),
                     eyes.get(name, "·")))
    r += ['<div class="row l0" style="margin-top:6px"><span class="car">▸</span><span class="nm" style="color:var(--dim)">docs-km</span><span class="act i">stopped</span></div>',
          '<div class="sh">Other terminals</div>',
          row("build-watch", "up", None, "", "·"), row("scratch", "up", None, "", "·"),
          '<div class="sh">Project files <span class="sp" style="flex:1"></span>read-only</div>']
    for n in ("Board", "Findings (3 unfiled)", "Reports", "Diary"):
        on = knowledge and n in ("Board", "Findings (3 unfiled)")
        r.append(f'<div class="row {"sel" if n=="Board" and knowledge else ""}"><span class="eye">▤</span><span class="nm">{n}</span><span class="eye">{"●" if on else "·"}</span></div>')
    r.append('</div>')
    return "\n".join(r)

def bot(on):
    names = ["Manager focus", "Worker grid", "All agents", "Knowledge", "＋ Save layout"]
    p = "".join(f'<span class="ps {"on" if n==on else ""}">{n}</span>' for n in names)
    return f'<div class="bot">{p}<span class="r1"><span>layout saved</span><span>input → focused panel only</span></span></div>'

def panel(title, body, rt="up", foc=False, style="", extra_tabs="", badges="", sub=""):
    return (f'<div class="pn {"foc" if foc else ""}" style="{style}"><div class="tabs">'
            f'<div class="tab on"><span class="dot {rt}"></span>{title} <small>{sub}</small></div>{extra_tabs}'
            f'<div class="tools">{badges}<span>⤢</span><span>—</span><span>✕</span></div></div>{body}</div>')

def page(name, sessions, sidebar, dock_style, panels, preset, extra=""):
    html = f'''<!doctype html><html><head><meta charset="utf-8"><title>{name}</title>
<link rel="stylesheet" href="mock.css"></head><body><div class="app">{top(sessions)}
<div class="main">{sidebar}<div class="dock" style="{dock_style}">{panels}</div></div>{bot(preset)}</div>
{extra}<div class="mock">MOCKUP · NOT A REAL BUILD</div></body></html>'''
    (HERE / f"{name}.html").write_text(html)

PIN = '<span class="badge pin">pinned</span>'

MGR = '''<div><pre><span class="d">● ListAgents</span>
  <span class="d">⎿ scribe (idle) · ask (idle) · wrk-gateway (busy) · wrk-ingest (busy) · wrk-storage (idle)</span>

<span class="d">● Bash(wrk status)</span>
  <span class="d">⎿</span> <span class="y">claimed</span>  1  gateway    map-api        t001  Map the gateway's public API surface
    <span class="y">claimed</span>  2  ingest     trace-flow     t002  Trace an ingest request end to end
    <span class="r">blocked</span>  3  scheduler  doc-subsystem  t003  Document the scheduler's retry/backoff policy
    <span class="b">open</span>     4  storage    map-schema     t004  Map the storage layer's table layout

<span class="w">●</span> Where we stand: two fronts are working, one task is blocked on t002, and
  wrk-storage is idle with t004 ready. wrk-scheduler is not up, so t003 could not
  be dispatched even once t002 lands.

  Next three, in order:
  <span class="w">1.</span> Dispatch t004 to wrk-storage now (no dependencies, worker idle).
  <span class="w">2.</span> When t002 comes back, unblock t003 and ask you to start wrk-scheduler.
  <span class="w">3.</span> Hand t001's finding to scribe as soon as wrk-gateway reports done.

<span class="g">&gt; go with 1. and hold t003 until I say</span>

<span class="d">● Bash(wrk task t004 status=claimed owner=wrk-storage why="idle front, no deps")</span>
<span class="d">● SendMessage(to="wrk-storage", message="t004: Map the storage layer's table layout
  | acceptance: tables + indexes listed with source file refs")</span>
  <span class="d">⎿ delivered</span>

<span class="w">●</span> t004 is with wrk-storage. t003 stays blocked until you release it. Waiting
  for worker replies; nothing is polling.

<span class="m">◆ message from wrk-gateway</span>
  <span class="d">done t001 @ ops/findings/t001-gateway-api.md</span>

<span class="d">● Bash(wrk task t001 status=done result=ops/findings/t001-gateway-api.md)</span>
<span class="d">● SendMessage(to="scribe", message="finding t001 @ ops/findings/t001-gateway-api.md — file it")</span>
</pre><div class="prompt">&gt; <span class="cur"></span></div>
<pre class="d" style="padding-top:2px">  ⏵⏵ accept edits on · mgr</pre></div>'''

GW = '''<pre><span class="m">◆ message from mgr</span>
  <span class="d">t001: Map the gateway's public API surface | acceptance:
  endpoint list + auth modes documented</span>

<span class="d">● Grep("router\\.(get|post|put|delete)", gateway/src)</span>
  <span class="d">⎿ 41 matches in 9 files</span>
<span class="d">● Read(gateway/src/routes/index.ts)</span>
<span class="d">● Write(ops/findings/t001-gateway-api.md)</span>
  <span class="d">⎿ 118 lines</span>
<span class="d">● SendMessage(to="mgr", message="done t001 @ ops/findings/…")</span>

<span class="w">●</span> Reported. Idle until the next dispatch.
</pre>'''

ING = '''<pre><span class="m">◆ message from mgr</span>
  <span class="d">t002: Trace an ingest request end to end</span>

<span class="d">● Bash(rg -n "enqueue\\(" ingest/ | head)</span>
  <span class="d">⎿ ingest/src/accept.ts:88:  await queue.enqueue(batch)</span>
<span class="d">● Read(ingest/src/accept.ts)</span>
<span class="d">● Read(storage/src/writer.ts)</span>

<span class="y">✻ Tracing the write path…</span> <span class="d">(2m 14s · esc to interrupt)</span>
</pre>'''

STO_WORK = '''<pre><span class="m">◆ message from mgr</span>
  <span class="d">t004: Map the storage layer's table layout | acceptance:
  tables + indexes listed with source file refs</span>

<span class="d">● Glob(storage/migrations/*.sql)</span>
  <span class="d">⎿ 14 files</span>
<span class="d">● Read(storage/migrations/0001_init.sql)</span>
<span class="y">✻ Reading migrations…</span> <span class="d">(38s · esc to interrupt)</span>
</pre>'''

BASE = {"mgr": ("up", "w"), "scribe": ("up", "w"), "ask": ("up", "i"), "wrk-gateway": ("up", "i"),
        "wrk-ingest": ("up", "w"), "wrk-scheduler": ("mi", None), "wrk-storage": ("up", "w"),
        "logs (shell)": ("up", None)}

# ---- 1. Manager focus ------------------------------------------------------
page("mock1-manager-focus", "6 of 7 roles up",
     side("mgr", BASE, {"mgr": "●", "wrk-gateway": "●", "wrk-ingest": "●"}),
     "grid-template-columns:1.55fr 1fr;grid-template-rows:1fr 1fr",
     panel("mgr", MGR, foc=True, style="grid-row:1/3", badges=PIN, sub="manager console")
     + panel("wrk-gateway", GW, sub="front: gateway")
     + panel("wrk-ingest", ING, sub="front: ingest",
             extra_tabs='<div class="tab"><span class="dot up"></span>wrk-storage</div>'),
     "Manager focus")

# ---- 2. Worker grid with a missing and an exited role ----------------------
S2 = dict(BASE); S2["wrk-storage"] = ("ex", None); S2["mgr"] = ("up", "a")
MISSING = '''<div class="hold"><span class="dot mi" style="width:14px;height:14px"></span>
<h3>wrk-scheduler is not running</h3>
<div>Declared in <code style="color:var(--txt)">workloads/orchard.yaml</code>, but there is no tmux session for it.<br>
Opening this panel did not start anything.</div>
<div style="display:flex;gap:8px;margin-top:6px"><span class="btn p">Start role…</span><span class="btn">Hide panel</span></div>
<div class="d" style="font-size:11.5px;color:var(--faint)">or from a shell: wrk up orchard wrk-scheduler</div></div>'''
EXITED = '''<div><pre><span class="d">● Read(storage/migrations/0007_partitions.sql)</span>
<span class="d">● Bash(wrk task t004 status=done result=ops/findings/t004-storage-tables.md)</span>

<span class="w">●</span> Reported to mgr. Idle.

<span class="g">&gt; /exit</span>

<span class="d">Pane is dead (status 0, Wed Nov 25 16:42:07 2026)</span>
</pre><div class="hold" style="padding-top:0"><div><b style="color:var(--bad)">Exited</b> — the session is kept so you can read the last screen.</div>
<span class="btn">Restart role…</span></div></div>'''
LOGS = '''<pre><span class="d">$ tail -F var/log/app.log</span>
16:43:51 <span class="g">INFO </span> gateway   GET /v1/batches 200 12ms
16:43:52 <span class="g">INFO </span> ingest    accepted batch b_81f2 (412 rows)
16:43:52 <span class="y">WARN </span> scheduler retry 2/5 job j_203 backoff=4s
16:43:53 <span class="g">INFO </span> storage   wrote b_81f2 partition 2026_11
16:43:56 <span class="y">WARN </span> scheduler retry 3/5 job j_203 backoff=8s
16:43:57 <span class="g">INFO </span> gateway   POST /v1/batches 202 9ms
</pre>'''
MENU = '''<div class="menu" style="left:150px;top:268px"><div>Open</div><div>Focus</div><div>Hide panel</div><div>Maximize<span class="k">⤢</span></div><hr>
<div class="h">Restart role…<span class="k">confirm</span></div><div class="danger">Stop role…<span class="k">confirm</span></div><hr>
<div style="color:var(--faint)">Copy attach command</div></div>'''
page("mock2-worker-grid", "5 of 7 roles up · 1 exited",
     side("wrk-storage", S2, {"wrk-gateway": "●", "wrk-ingest": "●", "wrk-scheduler": "●", "wrk-storage": "●", "logs (shell)": "●"}),
     "grid-template-columns:1fr 1fr;grid-template-rows:1fr 1fr",
     panel("wrk-gateway", GW, sub="front: gateway")
     + panel("wrk-ingest", ING, foc=True, sub="front: ingest",
             extra_tabs='<div class="tab"><span class="dot up"></span>logs <small>shell</small></div>')
     + panel("wrk-scheduler", MISSING, rt="mi", sub="missing")
     + panel("wrk-storage", EXITED, rt="ex", sub="exited"),
     "Worker grid", MENU)

# ---- 3. Knowledge ----------------------------------------------------------
RO = '<span class="badge">read-only</span>'
def tr(st, pr, tg, ob, i, title, owner, why):
    return (f'<tr><td><span class="st {st}">{st}</span></td><td>{pr}</td><td>{tg}</td><td>{ob}</td>'
            f'<td style="font-family:DejaVu Sans Mono;font-size:12px">{i}</td><td class="t">{title}</td>'
            f'<td>{owner}</td><td class="t" style="color:var(--dim)">{why}</td></tr>')
BOARD = ('<div class="info"><table><tr><th>Status</th><th>Pri</th><th>Target</th><th>Objective</th><th>Id</th>'
         '<th>Title</th><th>Owner</th><th>Why</th></tr>'
  + tr("done", 1, "gateway", "map-api", "t001", "Map the gateway's public API surface", "wrk-gateway", "entry point; map it before anything downstream")
  + tr("claimed", 2, "ingest", "trace-flow", "t002", "Trace an ingest request end to end", "wrk-ingest", "need the happy path before edge cases")
  + tr("blocked", 3, "scheduler", "doc-subsystem", "t003", "Document the scheduler's retry/backoff policy", "—", "held by operator; depends on t002")
  + tr("done", 4, "storage", "map-schema", "t004", "Map the storage layer's table layout", "wrk-storage", "idle front, no deps")
  + tr("open", 5, "gateway", "map-api", "t005", "List auth modes per endpoint group", "—", "follow-up from t001")
  + tr("dropped", 6, "ingest", "trace-flow", "t006", "Benchmark the accept path", "—", "out of scope for this pass")
  + '</table><div style="padding:8px 10px;color:var(--faint);font-size:11.5px">ops/board/queue.jsonl · 23 rows folded to 6 tasks · 1 malformed row skipped (line 17) · updated 16:44:02</div></div>')
FIND = '''<div class="info"><div class="md"><h2>t001 — Gateway public API surface</h2>
<div style="color:var(--dim)">ops/findings/t001-gateway-api.md · written by wrk-gateway · not yet filed by scribe</div>
<h4>What I did</h4>Listed every route registration under <code>gateway/src/routes/</code> and read the auth middleware each one mounts.
<h4>Command</h4><div class="blk">rg -n "router\\.(get|post|put|delete)" gateway/src | wc -l
41</div>
<h4>Result</h4>41 endpoints in 6 groups. Two auth modes: API key (<code>/v1/*</code>) and signed service token (<code>/internal/*</code>). <b>Proven:</b> the route list. <b>Inferred:</b> <code>/internal/health</code> skips auth (no middleware mounted; not exercised).
<h4>Links</h4><span class="lnk">gateway/src/routes/index.ts</span> <span style="color:var(--faint)">— links are shown as text; nothing here is clickable or executed</span></div></div>'''
MGR3 = '''<div><pre><span class="m">◆ message from wrk-storage</span>
  <span class="d">done t004 @ ops/findings/t004-storage-tables.md</span>

<span class="d">● Bash(wrk task t004 status=done result=ops/findings/…)</span>
<span class="d">● SendMessage(to="scribe", message="finding t004 @ … — file it")</span>

<span class="w">●</span> t004 is done and with scribe. Three findings
  are waiting to be filed. t003 is still held on
  your instruction, and wrk-scheduler is not up.

  Want me to open t005 on wrk-gateway next?
</pre><div class="prompt">&gt; yes, and release t003 once t002 is done<span class="cur"></span></div>
<pre class="d" style="padding-top:2px">  ⏵⏵ accept edits on · mgr</pre></div>'''
S3 = dict(BASE); S3["wrk-gateway"] = ("up", "i"); S3["wrk-storage"] = ("up", "i"); S3["mgr"] = ("up", "a")
page("mock3-knowledge", "6 of 7 roles up",
     side("", S3, {"mgr": "●"}, knowledge=True),
     "grid-template-columns:0.8fr 1.5fr;grid-template-rows:0.9fr 1fr",
     panel("mgr", MGR3, foc=True, style="grid-row:1/3", badges=PIN, sub="manager console")
     + panel("Board", BOARD, rt="", badges=RO, sub="task ledger")
     + panel("Findings", FIND, rt="", badges=RO, sub="t001-gateway-api.md",
             extra_tabs='<div class="tab">Reports</div><div class="tab">Diary</div>'),
     "Knowledge")
print("generated")
