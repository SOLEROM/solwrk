#!/usr/bin/env python3
"""Generate a throwaway Terminator config holding one layout `demoRef1`, a balanced
grid of terminals (one per agent). Written so it never touches the user's own
~/.config/terminator/config — runTerminator.sh launches `terminator -g <this>`.

Usage:
  mk_terminator_layout.py OUTFILE ROOT OPS PANE [PANE ...]
    PANE = "role" | "role/target"   (e.g. mgr, scribe, ask, worker/ingest)

Terminator panes are a binary tree: each HPaned/VPaned has exactly two children,
so we build the grid by recursive bisection, alternating split orientation by depth.
"""
import sys

def esc(s: str) -> str:
    # ConfigObj values: avoid commas (list separator). Our commands have none.
    return s.replace(",", " ")

def main() -> int:
    if len(sys.argv) < 5:
        print(__doc__); return 2
    out, root, ops, panes = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4:]

    specs = []  # (title, directory, command)
    for p in panes:
        role, _, target = p.partition("/")
        title = f"wrk-{target}" if role == "worker" and target else role
        cmd = f"env HOLD=1 {ops}/roles/launch.sh {role}" + (f" {target}" if target else "")
        specs.append((title, root, cmd))

    nodes = []           # list of (name, dict-of-fields) in config order
    cnt = {"n": 0, "t": 0}

    def build(items, parent, depth, order):
        if len(items) == 1:
            name = f"terminal{cnt['t']}"; cnt['t'] += 1
            title, directory, command = items[0]
            nodes.append((name, {
                "type": "Terminal", "parent": parent, "order": order,
                "profile": "default", "directory": directory,
                "command": esc(command), "title": esc(title),
            }))
            return
        name = f"child{cnt['n']}"; cnt['n'] += 1
        orient = "HPaned" if depth % 2 == 0 else "VPaned"   # columns first
        nodes.append((name, {
            "type": orient, "parent": parent, "order": order, "ratio": 0.5,
        }))
        mid = (len(items) + 1) // 2
        build(items[:mid], name, depth + 1, 0)
        build(items[mid:], name, depth + 1, 1)

    nodes.append(("window0", {"type": "Window", "parent": "", "order": 0,
                              "title": "demoRef1 agents", "size": "1500 900"}))
    build(specs, "window0", 0, 0)

    L = []
    w = L.append
    w("[global_config]")
    w("  dbus = False")                 # always spawn a fresh instance with OUR layout
    w("  title_use_system_font = True")
    w("[profiles]")
    w("  [[default]]")
    w("    scrollback_infinite = True")
    w("    scroll_on_output = False")
    w("[layouts]")
    w("  [[demoRef1]]")
    for name, fields in nodes:
        w(f"    [[[{name}]]]")
        for k, v in fields.items():
            w(f"      {k} = {v}")
    w("[keybindings]")
    with open(out, "w") as f:
        f.write("\n".join(L) + "\n")
    return 0

if __name__ == "__main__":
    raise SystemExit(main())
