# HTTP and WebSocket API

The cockpit page uses this API. You can use it too, for scripts.

Every answer is one JSON object:

```
{ "ok": true,  "data": …,    "error": null }
{ "ok": false, "data": null, "error": "the reason" }
```

Every request under `/api/` needs the header `Authorization: Bearer <token>`. A request
that is not GET also needs an `Origin` header equal to the cockpit's own address.

```
curl -s -H "Authorization: Bearer $(cat ~/.config/solwrk/token)" http://127.0.0.1:6009/api/workloads
```

## Routes

| Method and path | Answer |
|-----------------|--------|
| `GET /api/session` | `true` when the token is right. |
| `GET /api/health` | Open terminals, the largest output backlog seen, and memory in use. |
| `GET /api/workloads` | The snapshot: every workload with its roles and their states, and the other terminals. |
| `GET /api/workloads/:id/board` | The folded board: columns, fields, rows, and the count of skipped lines. |
| `GET /api/workloads/:id/flow` | The flow view: the boxes (you, roles, board, state folders) and the links between them, with task and file counts. |
| `GET /api/workloads/:id/files/:root` | The files of one state folder: path, size, change time. |
| `GET /api/workloads/:id/file/:root?path=…` | One file as text. At most 512 kB; `truncated` says if it was cut. |
| `POST /api/lifecycle` | Runs `wrk`. Body: `{ "verb": "up" | "down" | "restart", "workload": "name", "roles": ["id", …] }`. Answer: the exit code and the output. |
| `POST /api/workloads/remove` | Takes a workload off the menu: `{ "file" }`, the full path as in the snapshot. The file stays. `409` while it has terminals in tmux. Answer: the new snapshot. |
| `GET /api/menu` | `{ "open" }`: the name of the workload the cockpit showed last, or `null`. |
| `PUT /api/menu` | Sets it: `{ "open": "name" }`. |
| `GET /api/layouts/:id` | A saved layout, or `null`. The id is `ws.<workload>` (its workspace), `user.<workload>` (saved by hand) or `auto.last`. |
| `PUT /api/layouts/:id` | Saves a layout. |
| `GET /api/settings` | The settings the browser needs: `terminal_font_size` and `terminal_scrollback`. |
| `GET /api/config/tree` | The files of the Config view: layer, id, label, path, whether the file exists, which form fits it, and the error of a workload file that does not load. |
| `GET /api/config/doc?layer=…&id=…` | One file: its text, its fingerprint `sha`, and for a settings file the values in force below it. `layer` is `general`, `local` or `workload`. `id` is `solwrk.yaml`, a file name, or the full path of a workload file. |
| `POST /api/config/check` | Checks a text without saving. Body: `{ "layer", "id", "text" }`. Answer: `{ "problem": null }` or the reason. |
| `PUT /api/config/doc` | Saves a file. Body: `{ "layer", "id", "text", "sha" }`, where `sha` is the fingerprint from the last read, or `null` for a file that does not exist yet. |
| `GET /api/config/new` | For the New workload dialog: the default folder and the starting points. |
| `POST /api/config/workload` | Creates a workload: `{ "name", "dir", "template" }`, where `template` is `team`, `solo` or `shell`. Or lists an existing file: `{ "mode": "add", "file" }`. Answer: the workload file, as from `GET /api/config/doc`. |
| `GET /api/skills` | The skills in `skills/`: name, description, parameters, the values in force, and the state of each skill's session. |
| `GET /api/skills/:id` | One skill, with the text of its `SKILL.md`. |
| `PUT /api/skills/:id/values` | Saves parameter values for this host. Body: `{ "values": { key: value } }`. |
| `POST /api/skills/:id/spin` | Starts the skill's session by running `wrk skill`. Body: `{ "values" }` for this run. Answer: `code`, `output`, `session`, `terminalId`. |
| `POST /api/skills/:id/stop` | Ends the skill's session. |
| `GET /api/help/tree` | The pages of this manual: path and title, in reading order. |
| `GET /api/help/doc?path=…` | One manual page: path, title and Markdown text. |

## Status codes

| Code | Meaning |
|------|---------|
| 400 | A wrong parameter or body. |
| 401 | No token, or a wrong one. |
| 403 | A wrong Host or Origin, or a path outside the allowed folder. |
| 404 | Unknown route, workload, folder, file or page. |
| 409 | A config file was changed on disk since it was read: read it again. Or a new workload's name or folder is taken. |
| 413 | A file is too large (256 kB for a config file or a manual page). |
| 422 | A config text that would not load. The error says why. |
| 429 | Too many wrong tokens. Wait a minute. |
| 500 | An internal error. The details are in the cockpit's log, not in the answer. |

## WebSockets

A browser cannot set headers on a WebSocket, so the token is offered as a subprotocol:
the client asks for `solwrk` and `solwrk.auth.<token>`, and the server answers `solwrk`.

| Path | Purpose |
|------|---------|
| `/ws/events` | The server sends `{ "t": "snapshot", "data": … }` when anything changes, and `{ "t": "changed", "workload": …, "what": … }` when a board file or a state folder changes. |
| `/ws/term?id=…&cols=…&rows=…` | One terminal. `id` is a `terminalId` from the snapshot. |

On `/ws/term`:

- binary frames from the server are terminal output;
- the client sends `{ "t": "i", "d": "text" }` for input and `{ "t": "r", "c": cols, "r": rows }` for a resize;
- the server sends `{ "t": "exit" }` when the attachment ends, and `{ "t": "error", "message": … }` when it cannot attach.

Closing the socket only detaches. At most 64 terminals can be open at once.

See [Security](security.md) for the checks behind these rules.
