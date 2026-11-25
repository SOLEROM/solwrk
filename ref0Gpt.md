# solWorkbench — Dockable tmux Agent Operations Workbench

## 1. Product definition

solWorkbench is a self-hosted, Linux-first graphical workbench for supervising and interacting with multiple persistent terminal sessions, primarily standing Claude Code agents operating as a coordinated engineering team. It combines the navigation model of VS Code, the flexible docking experience of an IDE, and the process persistence of tmux.

The product is a presentation and observability layer, not an AI orchestration framework. It must support ordinary interactive shells as well as Claude Code, and must not require agents to use a proprietary runtime, messaging protocol, or task scheduler.

The primary use case is an operator interacting with a manager agent while simultaneously observing and occasionally interacting with several specialist workers. The operator can rearrange, resize, hide, restore, and maximize individual terminal panels without interrupting the underlying processes.

**Core design principle: the workbench owns the views, tmux owns the terminal runtime, and the existing project owns the agents and their coordination.**

## 2. Existing system and integration boundary

The initial integration target is the existing `ps/` team of standing interactive Claude Code sessions:

| Identity | Responsibility |
|---|---|
| `mgr` | Primary operator console, delegation and sole ownership of the `queue.jsonl` task ledger |
| `wrk-gateway` | Gateway subsystem specialist |
| `wrk-ingest` | Ingest subsystem specialist |
| `wrk-scheduler` | Scheduler subsystem specialist |
| `wrk-storage` | Storage subsystem specialist |
| `scribe` | Sole writer of diary and knowledge-management content |
| `ask` | Read-only investigation |

The existing launcher establishes stable Claude `--name` identities and the shared `acceptEdits` permission mode. Agents coordinate through the existing native `SendMessage` mechanism, which is expected to wake idle peers without file-based messaging or polling. The existing ledger and `ops/findings/`, together with the diary/KM, remain the authoritative durable project state.

The workbench must preserve these identities, launch environments, permission settings, working directories, and communication semantics. It must not launch replacement Claude processes merely because a panel is opened. It must not introduce a second task ledger, duplicate agent messages, change permission modes, or write to agent-owned project files. Existing `ps/` scripts remain the authority for agent lifecycle operations.

The design assumes that agents are hosted in discoverable tmux sessions or panes. The exact mapping, socket location, and launcher interface must be established during integration; the workbench must not assume that Claude names and tmux session names are identical. If the existing launcher does not use tmux, adapting that launcher is a separate integration task requiring explicit approval.

## 3. User experience and visual design

The interface should resemble a compact dark-themed engineering IDE rather than a collection of browser tabs or a terminal multiplexer TUI.

```text
┌──────────────────────────────────────────────────────────────────────┐
│ solWorkbench / Project                          Session connectivity │
├──────────────────┬──────────────────────────┬────────────────────────┤
│ AGENT TEAM       │ mgr — Manager Console    │ wrk-gateway            │
│ ● mgr            │                          │ Interactive terminal   │
│ ● wrk-gateway    │ Interactive Claude CLI   ├────────────────────────┤
│ ● wrk-ingest     │                          │ wrk-ingest             │
│ ○ wrk-scheduler  │                          │ Interactive terminal   │
│ ◐ wrk-storage    ├──────────────────────────┴────────────────────────┤
│ ○ scribe         │ wrk-scheduler            │ wrk-storage            │
│ ○ ask            │ Interactive terminal     │ Interactive terminal   │
│                  │                          │                        │
│ WORKSPACE        │                          │                        │
│ Task ledger      │                          │                        │
│ Findings         │                          │                        │
│ Diary / KM       │                          │                        │
├──────────────────┴──────────────────────────┴────────────────────────┤
│ Manager focus | Worker grid | All agents | Knowledge                 │
└──────────────────────────────────────────────────────────────────────┘
```

### Navigation sidebar

A persistent, resizable and collapsible sidebar presents a tree of projects, agent groups, tmux sessions, windows and panes as appropriate. Agent aliases should be shown instead of raw tmux identifiers when a mapping exists. Unmapped sessions should remain accessible in a generic terminal group.

Selecting an agent focuses its existing panel or opens a new view if hidden. Other visible panels must remain visible. The sidebar should distinguish selected, visible, hidden, disconnected and attention-required states. Agent activity indicators must be separate from terminal connectivity indicators. Context actions should include open, focus, hide, maximize, and explicit lifecycle operations where configured.

### Dockable workspace

The central workspace must support multiple independent interactive terminals simultaneously, including terminals from different tmux sessions. Panels must support nested horizontal and vertical splits, drag-and-drop docking, tab groups, resizing, maximize/restore, and hide/reopen. A hidden panel is not a terminated agent. Closing a panel should detach or release its view only. Termination must be a separate, clearly labeled, confirmed action.

The manager should have a prominent position in the default layout. Pinning means preserving its presence when switching worker views; this behavior can be implemented at the application level without requiring commercial docking extensions. Users must still be able to deliberately hide it or choose another layout.

Provide layout presets for Manager Focus, Worker Grid, All Agents, and Knowledge, plus user-defined layouts. Save panel positions, sizes, tabs, visibility, and sidebar width. Restore layouts by logical agent identity, not transient tmux IDs. Missing sessions should appear as disconnected placeholders rather than silently spawning replacements.

### Terminal behavior

Each terminal is a real interactive terminal, not a transcript viewer. It must support ANSI rendering, alternate-screen applications, Unicode, scrolling, selection, copy/paste, keyboard input, interactive Claude prompts, and terminal resizing. Terminal input goes directly to the selected session. Focus and selection must not send unintended keystrokes. Simultaneous views should not broadcast input by default.

### Project information panels

After the terminal workbench is stable, add dockable read-only panels for the task ledger, findings and diary/KM. Render the existing data rather than creating a parallel source of truth. Handle incomplete JSONL records, file replacement and parse errors gracefully. File contents must be treated as untrusted data, including Markdown and links.

## 4. Technology foundation and upstream references

Build a small dedicated application from established components rather than forking an agent orchestration platform. Use the open-source core of each dependency; avoid commercial-only features in the baseline.

| Component | Selected technology and upstream repository | Purpose |
|---|---|---|
| Frontend | [React](https://github.com/facebook/react) | Component-based GUI |
| Language | [TypeScript](https://github.com/microsoft/TypeScript) | Typed contracts across frontend and backend |
| Build tooling | [Vite](https://github.com/vitejs/vite) | Development server and production frontend build |
| Docking | [Dockview](https://github.com/dockview/dockview) | IDE-style docking, tabs, splits and layout serialization |
| Navigation | [React Arborist](https://github.com/brimdata/react-arborist) | Interactive hierarchical session tree |
| Terminal | [xterm.js](https://github.com/xtermjs/xterm.js) | Browser terminal emulation, including fit addon |
| Runtime | [Node.js](https://github.com/nodejs/node) | Local backend runtime |
| PTY | [node-pty](https://github.com/microsoft/node-pty) | Native pseudo-terminal hosting for tmux clients |
| HTTP server | [Fastify](https://github.com/fastify/fastify) | Local application server and API |
| Transport | [ws](https://github.com/websockets/ws) | Bidirectional WebSocket terminal and event transport |
| UI state | [Zustand](https://github.com/pmndrs/zustand) | Session metadata, panel state and preferences |
| File monitoring | [Chokidar](https://github.com/paulmillr/chokidar) | Optional read-only project data updates |
| Persistent terminal runtime | [tmux](https://github.com/tmux/tmux) | Existing persistent terminal sessions |
| Desktop packaging (optional) | [Electron](https://github.com/electron/electron) | Standalone Linux desktop experience |

Additional references: [Dockview documentation and demos](https://dockview.dev/), [xterm.js documentation](https://xtermjs.org/), [tmux Control Mode documentation](https://github.com/tmux/tmux/wiki/Control-Mode), [Claude Code repository](https://github.com/anthropics/claude-code), [Claude Code hooks documentation](https://code.claude.com/docs/en/hooks), and [Claude Code agent teams documentation](https://code.claude.com/docs/en/agent-teams).

Alternative docking foundations, only if Dockview fails a required capability: [FlexLayout](https://github.com/caplin/FlexLayout), [Golden Layout](https://github.com/golden-layout/golden-layout), or, for a native C++ desktop redesign, [Qt Advanced Docking System](https://github.com/githubuser0xFFFF/Qt-Advanced-Docking-System). Do not combine multiple docking frameworks.

Before implementation, verify current upstream licenses, compatible versions, maintenance status, native build requirements and the availability of required features in the free editions. Pin dependency versions. This specification does not claim a tested dependency combination.

## 5. Logical architecture

```mermaid
flowchart TD
    UI[React workbench] --> Tree[Agent and session tree]
    UI --> Dock[Dockview panels]
    Dock --> Term[xterm.js terminals]
    Dock --> Info[Read-only project panels]
    Tree --> API[Local backend API and WebSocket]
    Term <--> API
    Info --> API
    API --> Registry[Session registry]
    API --> Broker[PTY broker]
    API --> Observer[Optional status and file observers]
    Registry --> Tmux[Existing tmux server]
    Broker <--> Tmux
    Tmux --> Agents[Existing named Claude agents and shells]
    Agents --> State[Existing ledger, findings and KM]
    Observer --> State
    Observer -. optional lifecycle events .-> Agents
    API --> Launcher[Existing ps lifecycle scripts]
    Launcher --> Agents
```

### Frontend

Owns presentation, navigation, docking, terminal rendering, keyboard focus, layout presets and user preferences. It does not own shell processes. A terminal view binds to a stable logical session reference through the backend. Moving a panel must not recreate its agent. The frontend must distinguish a panel being hidden from a transport being disconnected or a session being terminated.

### Backend

Runs on the same Linux host and under the same user account as the target tmux server by default. Owns session discovery, identity mapping, PTY attachment, terminal transport, resize coordination, optional observability, and explicitly authorized lifecycle requests. It must not become a second agent manager.

### Session registry

Maintains the relationship between logical agent identity, tmux server/socket, session, window, pane, connectivity and optional activity state. Discover sessions created outside the workbench and reconcile additions, removals and renames. Keep transient tmux IDs separate from stable workspace aliases. A session registry entry is metadata, not a new agent instance.

### PTY broker and tmux integration

For the MVP, use a conventional tmux client running inside a node-pty pseudo-terminal for each attached terminal view. Stream terminal output to xterm.js and forward input and resize events in the opposite direction. The broker must detach clients cleanly without killing their underlying sessions. Reconnecting should attach to the existing process and render its current screen, not replay user input or restart Claude.

A normal tmux attachment renders a session's active window and its native panes; it does not automatically isolate an arbitrary pane. Prefer one independently dockable agent per tmux session for the MVP where the existing launcher supports it. If agents share a tmux session, retain its native layout or explicitly design pane-level attachment semantics. Do not silently reorganize the running team.

Use tmux discovery commands initially. Add a dedicated tmux Control Mode connection for event-driven registry updates when needed. Control Mode may later support direct per-pane integration, but it requires handling its protocol, escaping, output reconstruction, input routing and resize semantics. Do not confuse raw pane output with a fully rendered terminal screen.

Define a sizing policy for multiple clients attached to the same session. Prefer one active interactive view per agent initially, and test external SSH attachments and tmux window-size policies. Avoid resize loops and unexpected changes to other clients. Use bounded output buffering and backpressure so a busy agent cannot exhaust backend memory.

### Observability

Session existence and attachment state come from tmux. Claude activity is a separate optional capability. Use supported Claude lifecycle hooks to emit lightweight, local, nonblocking status events when compatible with the existing team. Map events to stable agent identities and distinguish working, idle, attention required, offline and unknown. Do not infer that a quiet terminal is idle. Do not treat hook events as authoritative task completion or assume every native peer message produces a particular hook without testing.

Observability must not change agent permissions, block tool execution, inject prompts, or become a dependency of native SendMessage. If hooks are unavailable, display unknown activity while retaining fully functional terminals. Do not capture prompts or tool payloads unnecessarily.

## 6. State ownership and lifecycle contracts

| State or operation | Authority |
|---|---|
| Agent creation, restart and termination | Existing `ps/` lifecycle scripts |
| Running shell and terminal session | tmux |
| Agent-to-agent messaging | Existing native Claude SendMessage |
| Task ledger | `mgr` |
| Diary/KM writes | `scribe` |
| Findings | Existing project ownership rules |
| Panel arrangement and layout presets | Workbench |
| Connection metadata and activity indicators | Workbench, derived from runtime events |

Persist only GUI configuration, workspace definitions, logical identity mappings and layout preferences in workbench-owned storage. Terminal history remains subject to tmux history configuration; do not promise unlimited scrollback or persistence across host reboot. No new database is required for the MVP. Runtime status should be reconstructed after restart rather than treated as durable truth.

Opening, closing, moving, hiding or maximizing a panel must never implicitly start, restart or terminate an agent. Closing the browser, restarting the backend or shutting down the desktop application must leave tmux sessions running. Host reboot recovery is outside the GUI lifecycle guarantee and belongs to the existing launcher/runtime recovery policy.

## 7. Build and deployment concept

Use a single repository with distinct frontend, backend, shared protocol/contracts, workspace configuration, optional hooks, and tests. Keep Electron packaging optional and separate from core functionality. Separate the docking shell from terminal components and the session registry from the PTY broker so each can be tested independently.

The default deployment is a local Node.js service serving the compiled frontend and WebSocket endpoint on loopback. Run the backend as the owner of the existing tmux server, not as root. The browser accesses the local service; an optional Electron wrapper can present the same application as a desktop window. Do not require Docker for the first release: container isolation complicates access to the host tmux socket, user identity and filesystem. Container deployment may be considered later with an explicit security model.

Provide documented development and production startup workflows, dependency prerequisites (Linux, tmux, supported Node.js version and native PTY build requirements), configuration examples, and a single documented application start entry point. Optionally support a user-level systemd service for automatic backend startup. Starting the workbench service must not automatically launch the agent team unless the operator explicitly configures that behavior.

Workspace configuration should identify the project root, tmux socket/server, logical agents and target mappings, optional approved lifecycle script paths, and read-only project file locations. Support multiple project definitions without mixing sessions or exposing unrelated project data. No Claude credentials should be copied into workbench configuration.

## 8. Operational workflow

1. Start the existing agent team using its normal `ps/` workflow.
2. Start solWorkbench and open the local browser URL or desktop application.
3. Select the configured project; the backend discovers existing tmux sessions and resolves agent identities.
4. Restore the saved layout or select Manager Focus. Interact with `mgr` while observing selected workers.
5. Click agents in the sidebar to focus or restore their terminals. Drag, split, resize or tab panels as required. Switch presets without affecting agent processes.
6. Inspect the task ledger and findings in read-only panels when those features are enabled. Continue delegation through the manager's existing native Claude interface.
7. Close the workbench at any time. Reopen it to reconnect to the same running team. Use explicit lifecycle controls or the original scripts to stop agents when desired.

## 9. Security and reliability requirements

A terminal workbench exposes the effective privileges of its host user. Treat access as equivalent to shell access. Bind to loopback by default, validate WebSocket origins, authenticate connections (including local browser connections), and restrict lifecycle operations to configured actions and arguments. Do not construct arbitrary shell commands from client-supplied session names or paths. Remote access must be explicitly enabled and protected by authenticated TLS or an SSH tunnel with appropriate application authentication. Never expose an unauthenticated terminal endpoint to the LAN or Internet.

Constrain project file viewers to configured roots, account for symlink traversal, sanitize rendered content, and avoid logging terminal contents, secrets or credentials by default. Electron, if used, must isolate renderer processes and avoid exposing unrestricted Node.js capabilities to web content. Preserve the existing agent permission configuration; the workbench is not a sandbox and does not strengthen Claude's permission boundaries.

Handle missing tmux servers, missing sessions, backend restarts, transport failures, slow consumers and stale status events. Display errors and disconnected placeholders rather than silently restarting agents. Reconnection must not duplicate input. Keep terminal streams isolated by session identity and use bounded resource consumption. Session shutdown must be explicit and confirmed.

## 10. Delivery stages and acceptance criteria

### Stage 1 — Terminal workbench MVP

Deliver the React/Dockview shell, session tree, xterm.js terminal panels, local backend, PTY attachment and tmux discovery. Support independent simultaneous sessions, focus, drag/drop, splits, resize, hide/restore, maximize and saved layouts. Use generic shell sessions for initial tests, then integrate the existing team without changing its orchestration.

### Stage 2 — Agent-aware presentation

Add project configuration, stable identity mapping, manager-focused presets, connectivity indicators, optional Claude status hooks and explicit lifecycle controls. Verify native peer communication and existing launch behavior remain intact.

### Stage 3 — Project observability and packaging

Add read-only ledger, findings and KM panels, notifications, optional desktop packaging and user-service startup. Introduce event-driven tmux discovery where justified. Remote access and multi-user support are separate extensions, not baseline requirements.

### Acceptance tests

- Discover externally created tmux sessions and all seven configured agents without spawning duplicates.
- Clicking a sidebar item focuses or opens its terminal while other selected terminals remain visible.
- Display multiple independent tmux sessions simultaneously and support docking, resizing, tabs, hide/restore and maximize/restore.
- Execute interactive commands and Claude prompts correctly, including alternate-screen rendering and keyboard input.
- Preserve agent processes and identities when panels close, layouts change, the browser disconnects, or the backend restarts.
- Restore saved layouts and reconnect to existing sessions; represent missing sessions without auto-launching replacements.
- Verify that native SendMessage still wakes an idle peer in the actual installed Claude environment, and that the workbench introduces no alternative agent messaging or polling mechanism.
- Verify resize behavior with external tmux clients, bounded buffering under high output, and clean detach behavior.
- Ensure optional activity indicators degrade to unknown when telemetry is unavailable.
- Ensure ledger and knowledge panels cannot modify agent-owned files.
- Verify authentication, origin checks, restricted lifecycle actions, and loopback-only default exposure.

## 11. Design constraints and open integration decisions

The baseline is a single-user Linux application, browser-first with optional Electron packaging. This is a proposed design choice, not a requirement to use a browser permanently. The application is deliberately independent of Claude-specific orchestration and Git worktree management.

Before coding, inspect the existing `ps/` launcher and actual tmux topology; establish whether each agent is an independent session or a pane, how stable names are assigned, which tmux socket is used, and how lifecycle operations are invoked. Validate Dockview's free-core capabilities, particularly application-level pinning and hide/restore. Validate native Claude hook coverage and SendMessage behavior against the installed version rather than relying on assumed event semantics. Confirm whether the operator wants persistent GUI configuration per project or globally shared presets.

Do not expand the initial scope into a new agent framework, custom chat protocol, automated task scheduler, full IDE, or replacement knowledge-management system. The first successful release is a reliable dockable graphical frontend over the existing persistent terminal team.
