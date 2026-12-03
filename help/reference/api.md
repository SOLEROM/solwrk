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
| `GET /api/workloads` | The snapshot: every workload with its roles and their states, and the other terminals. A workload carries `outputLog` (`{ "maxKb" }`, or `null` when the file does not ask for the log); a role carries `logging` (its output is being written to its log now) and `hasLog` (a log is on disk). |
| `GET /api/workloads/:id/board` | The folded board: `rel`, `columns`, `fields`, `statusEnum` and `frontField` (the board's `status_enum` and `front_field`, which the panel's sort and front filter go by), the folded `rows`, `lines` (rows in the file, empty lines not counted), `malformed` (how many were skipped), `skipped` (their line numbers, from 1, at most the first 50) and `mtime` (when the file last changed, in ms since 1970; `null` if there is no file). For a fenced board also `fenced` (`true` once the ledger has its `init` row), `ignored` (rows that changed nothing: `line`, `id`, `op`, `reason`; at most the last 50), `ignoredCount` and `unreadEvents`. `group` names the workloads that share the ledger. The fold is the one `wrk status` prints. |
| `GET /api/workloads/:id/flow` | The flow view: the boxes (you, roles, board, state folders) and the links between them, with task and file counts. |
| `GET /api/workloads/:id/roles` | The roles view: `workload`, `file`, `namePrefix`, `activityHooks` and `roles`, one entry per role as the workload file defines it now, with the defaults and the fronts applied: `id`, `base`, `front`, `kind`, `name`, `pin`, `defaultUp`, `permissionMode`, `tools`, `model` (the model the role would start with; `null`: Claude's default), `modelSource` (`claude` or `local`; `null` for a shell role), `promptRef` and `bootRef` (as the file names them), `promptSource` and `bootSource` (`builtin`, `file` or `inline`), `prompt` and `boot` (the texts with the variables filled in), `command` (a shell role), `launch` (the command line, with `<prompt>`, `<boot turn>` and `<activity hooks>` in place of the long texts) and `error` (why a prompt could not be read, or that a local model is asked for and none is named, else `null`). `404` for an unknown workload. |
| `GET /api/workloads/:id/files/:root` | The files of one state folder: path, size, change time. |
| `GET /api/workloads/:id/file/:root?path=…` | One file as text. At most 512 kB; `truncated` says if it was cut. |
| `GET /api/workloads/:id/search?q=…` | Search across the state folders of the workload. `q` is 2 to 200 characters of one line, after the blanks around it are dropped; it is taken as plain text, never as a pattern, and case is ignored. Answer: `query`, `roots` (the state keys searched; a folder that does not exist yet is left out), `files` (each `{ root, path, matches, more }`, a match being `{ line, text, hits, cutStart, cutEnd }`: the line number from 1, the line or a 240-character part of it, and the `[start, end]` places of the hits in `text`), `total` (matching lines returned), `scanned` (files read), `skipped` (`large`, `binary`, `unreadable`: files not read) and `truncated`, the limits that cut the result short: `matches` (200 lines in all), `perFile` (20 lines of one file; that file has `more: true`), `files` (1000 files read), `bytes` (16 MB read), `listing` (a folder has more than the 500 files that are listed). An empty `truncated` means the result is whole. Files over 512 kB, files that are not text, hidden files and symbolic links are not read. `400` for a `q` that cannot be searched for, `404` for an unknown workload. Not the find in a terminal below. |
| `GET /api/workloads/:id/log/:role?bytes=…` | The output log of a role (a workload with `output_log: true`), also when the role is down: `{ "role", "exists", "size", "shown", "truncated", "mtime", "data" }`. `data` is the newest part of the log as base64: raw terminal output. `bytes` is how much to send, 1 MB by default and 8 MB at most; `truncated` says that older output is on disk and was not sent, and the part then starts at a line. A role without a log answers `exists: false`. `400` for a role that is not an id, or a bad `bytes`. |
| `POST /api/workloads/:id/log/:role/remove` | Deletes that log. While the role is being logged the file is emptied and the log goes on. Answer: `{ "role", "freed", "emptied" }`, `freed` in bytes. `404` if the role has no log. |
| `POST /api/lifecycle` | Runs `wrk`. Body: `{ "verb": "up" | "down" | "restart", "workload": "name", "roles": ["id", …] }`. Answer: the exit code and the output. Without roles, `up` means the default set and `down` the whole workload; such a call is refused with `409` while another workload-level action runs on the workload. |
| `POST /api/workloads/:id/team` | The whole team at once. Body: `{ "verb": "up" | "restart" | "down" }`. `up` starts every role that is not running, `restart` and `down` take every role that has a session. Runs `wrk <verb> <file> --all --json`. Answer: `{ "workload", "verb", "code", "roles", "error" }`; `roles` holds one `{ "role", "action", "ok", "detail"? }` per role that was touched, in the order of the file, and `code` is 1 when one of them failed. `error` is set when the runner failed as a whole. While it runs, each result is also sent on `/ws/events`. `400` for another verb, `404` for an unknown workload, `409` while another workload-level action runs on the same workload. |
| `POST /api/workloads/:id/fronts` | Adds a front to a worker role and starts it. Body: `{ "role", "front", "defaultUp"? }`: `role` is the id as written in the workload file (`wrk`, not `wrk-alpha`) and must have `fronts`; `front` is 1 to 24 letters, digits, `-` and `_`, not a front the role has (case ignored), and `<role>-<front>` must be a free role id of at most 40 characters; `defaultUp` (default `true`) says whether the new role is in the default set. The file is written as by `PUT /api/config/doc`, then `wrk up` starts the role. Answer: `{ "role", "terminalId", "started", "output", "snapshot" }`. With `started: false` the file holds the front but the role did not start, and `output` says why. `400` for a bad role or name (nothing is written), `409` if the file changed on disk meanwhile or another workload-level action runs, `422` if the result would not load. |
| `POST /api/workloads/:id/fronts/remove` | Stops a front's role, then takes the front out of the workload file. Body: `{ "role", "front" }`. Answer: `{ "role", "snapshot" }`. `400` for a front the role does not have, and for its last front; `409` as above. If the role cannot be stopped, the file is not changed. |
| `POST /api/terminals/find` | Find in a terminal's history. tmux searches, in the copy mode of the pane, and scrolls every client of the session to the match. Body: `{ "terminalId", "step", "query" }`. `step` is `first` (search towards older output), `older`, `newer` (the next match that way) or `close` (leave the copy mode; no `query`). `query` is 1 to 200 characters of one line, taken as text. Answer: `{ "found", "count" }`; `count` is the number of matches in the whole history after `first`, otherwise `null`. No terminal text is returned. `404` for a terminal that is not running. |
| `POST /api/workloads/:id/refresh` | Reads the project again: the workload file whatever its timestamp, the tmux sessions, and the watches on the board and the state folders. Sends a `changed` event for `config`, `board` and every state folder of the workload, so that open panels reload. Starts, stops and writes nothing. Answer: the new snapshot. |
| `POST /api/workloads/remove` | Takes a workload off the menu: `{ "file" }`, the full path as in the snapshot. The file stays. `409` while it has terminals in tmux. Answer: the new snapshot. |
| `GET /api/menu` | `{ "open" }`: the name of the workload the cockpit showed last, or `null`. |
| `PUT /api/menu` | Sets it: `{ "open": "name" }`. |
| `GET /api/layouts/:id` | A saved layout, or `null`. The id is `ws.<workload>` (its workspace), `user.<workload>` (the one saved layout of earlier versions) or `auto.last`. |
| `PUT /api/layouts/:id` | Saves a layout. |
| `GET /api/named-layouts/:workload` | The layouts saved under a name for one workload, in the order of the list (as made, unless moved with `reorder`): `[{ "name", "at" }]`, `at` being the time of the save in ms since 1970. On the first call, a `user.<workload>` layout from before is taken over as the layout `Saved layout`. `500` with the reason if the file is damaged; it is not overwritten. |
| `GET /api/named-layouts/:workload/layout?name=…` | One named layout as it was stored, the hidden panels in it. Names are compared without regard to case. `404` if there is none. |
| `PUT /api/named-layouts/:workload` | Saves a layout under a name. Body: `{ "name", "layout", "overwrite" }`. The name is 1 to 40 characters after trimming. `400` for a bad name or a `layout` that is not an object; `409` if the name exists and `overwrite` is not `true`, or if the workload already has 30. Answer: the new list. |
| `POST /api/named-layouts/:workload/rename` | Body: `{ "from", "to" }`. `404` if `from` does not exist, `400` for a bad name, `409` if another layout has the name. Answer: the new list. |
| `POST /api/named-layouts/:workload/remove` | Deletes one: `{ "name" }`. `404` if it does not exist. Answer: the new list. |
| `POST /api/named-layouts/:workload/reorder` | Moves one a place in the list: `{ "name", "direction" }`, `direction` being `-1` (up) or `1` (down). `404` if it does not exist, `400` for another `direction` or when it is already at that end. Answer: the new list. |
| `GET /api/settings` | The settings the browser needs: `terminal_font_size` and `terminal_scrollback`. |
| `GET /api/shortcuts` | The keyboard shortcuts in force: `{ "bindings": { command id: [combo, …] }, "errors": [text, …] }`. `bindings` has every command, with the defaults where `shortcuts.yaml` says nothing. `errors` names the entries of the file that are not used; a file that cannot be read gives the defaults and one error. The file is read on every call. It is changed with `PUT /api/config/doc`, layer `local`, id `shortcuts.yaml`. |
| `GET /api/models` | The models the Config view offers: `source` and `localModel` (the app settings `model_source` and `local_model` in force), `claude`: `models` (the names offered for Claude Code: the built-in ones, and what Anthropic lists when the backend has `ANTHROPIC_API_KEY`), `listed` (whether that list was read) and `error` and `local`: `url` (the app setting `local_model_url`), `models` (what that server lists now, each with `name`, `size` and `params`, the last two `null` when the server does not say) and `error` (why the server could not be asked, else `null`). The server is asked on every call, for at most 3 seconds. Its address is never taken from the request. |
| `GET /api/config/tree` | The files of the Config view: layer, id, label, path, whether the file exists, which form fits it, and the error of a workload file that does not load. |
| `GET /api/config/doc?layer=…&id=…` | One file: its text, its fingerprint `sha`, and for a settings file the values in force below it. `layer` is `general`, `local` or `workload`. `id` is `solwrk.yaml`, a file name, or the full path of a workload file. |
| `POST /api/config/check` | Checks a text without saving. Body: `{ "layer", "id", "text" }`. Answer: `{ "problem": null }` or the reason. |
| `PUT /api/config/doc` | Saves a file. Body: `{ "layer", "id", "text", "sha" }`, where `sha` is the fingerprint from the last read, or `null` for a file that does not exist yet. |
| `GET /api/config/new` | For the New workload dialog: the default folder and the starting points. |
| `GET /api/config/browse?dir=` | For the file picker of that dialog: one folder of the host (`dir` is a full path or `~/…`; without it, the folder solWrk runs from). Answer: `dir`, `parent` (`null` at `/`), `entries` (`name`, `path`, `folder`): subfolders, then `.yaml`/`.yml` files, hidden ones left out, at most 1000, and `more` when there were more. |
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
| `/ws/events` | The server sends `{ "t": "snapshot", "data": … }` when anything changes, and `{ "t": "changed", "workload": …, "what": … }` when a board file or a state folder changes. While a team-wide action runs: `{ "t": "team", "workload", "verb", "done", "total", "end", "result" }` after each role (`result` is that role's `{ "role", "action", "ok", "detail"? }`), and once more with `end: true` and no result when the action is over, also when it failed. |
| `/ws/term?id=…&cols=…&rows=…` | One terminal. `id` is a `terminalId` from the snapshot. |

On `/ws/term`:

- binary frames from the server are terminal output;
- the client sends `{ "t": "i", "d": "text" }` for input and `{ "t": "r", "c": cols, "r": rows }` for a resize;
- the server sends `{ "t": "exit" }` when the attachment ends, and `{ "t": "error", "message": … }` when it cannot attach.

Closing the socket only detaches. At most 64 terminals can be open at once.

See [Security](security.md) for the checks behind these rules.
