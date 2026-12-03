# Troubleshooting

## The cockpit

| What you see | Cause and what to do |
|--------------|----------------------|
| `that port is already in use` | Another cockpit runs already, often the service. Check `systemctl --user status solwrk`, or use `./run.sh --port N`. |
| The sign-in box appears | The browser has no token, or the token changed. Open the sign-in link again. As a service: `journalctl --user -u solwrk -n 20 --no-pager`. |
| `forbidden host` | You opened the cockpit by a name it does not know. Use the address from the printed link, or add the name to `allowed_hosts` in the config file. Without `--public` only `127.0.0.1` and `localhost` work. |
| `too many wrong tokens; wait a minute` | Wait one minute, then sign in with the right link. |
| `backend unreachable` in the top bar | The cockpit process stopped. Start it again. The roles kept running, and the page reconnects by itself. |
| The page says the frontend is not built | Run `./install.sh`. |
| A workload is not in the menu | Start it once with `wrk up`, or add it in the Config view (**New workload**, then **Add an existing file**), or add its file to `workloads` in a settings file. |
| **invalid workload file** in the menu | The line under it gives the file, line and reason. Fix the file; the menu updates by itself. Drop a file that is gone with `wrk forget`. |
| The switch says `notify: title only` | The browser cannot show notifications here: the address is plain HTTP (`--public`), or notifications are blocked for it. Hold the pointer over the switch to read which. The count in the tab title still works. See "Notifications" in [The cockpit](../guide/cockpit.md). |
| `notify: on`, but no notification appears | They are sent only while the cockpit tab is in the background, and only for a change (a role starts to need you, or exits). Check also that the operating system shows browser notifications and is not in a "do not disturb" mode. |
| The Help view says no pages were found | The `help/` folder of solWrk is missing or empty. |

## Roles

| What you see | Cause and what to do |
|--------------|----------------------|
| A role is **exited** right after start | Open its panel and read the last lines. A common cause is that `claude` is not on `PATH`: the pane then says so. Once the cause is fixed, use **Restart role…** in the line below the terminal. |
| A pane says `uses a local model, but none is named` | The model source is `local` and neither the role, nor the workload's `defaults`, nor the app setting `local_model` names a model. Choose one in the Config view, then restart the role. |
| A pane says `has the model "…", a Claude model, but the model source is local` | The workload's source is `local` (its own `defaults.model_source`, or the app setting), and the role or the `defaults` still name a Claude model. Choose a local model for it in the Config view, or set the workload's model source to **Claude Code**. |
| A role with a local model starts, then every turn fails | The local model server is not running at `local_model_url`, or it does not have the model. The Config view lists what the server has. For Ollama: `ollama list`, `ollama pull <model>`. |
| A model list in the Config view says the local server could not be asked | Nothing answers at `local_model_url` (app settings, **Models**). Start the server or correct the address, save, and open the file again. |
| `"claude" is not on PATH` under the service | Run `deploy/systemd/install.sh` again from a shell where `claude` is found. Its `PATH` is written into the unit. |
| `wrk: refused: …` with status 3 | A command of a fenced board did not fit the board's state, and nothing was written. The line `next:` says what to do. See [A fenced board](../guide/board.md#a-fenced-board). |
| A task is `blocked` with `interrupted: …` | Its worker was restarted, stopped, or went away while it held the task. Look at what the worker left, then `wrk reopen <id> --why …` and claim it again, or `wrk cancel <id> --why …`. |
| `wrk status` says rows were *ignored* | A row in the ledger was not a legal operation: written by hand, by a prompt that still uses `wrk task <id> status=…`, or for an attempt that is no longer current. It changed nothing. The line gives the row and the reason. |
| `wrk up` says `refused: … is claimed, and a legacy claim does not say which session holds it` | The workload file asks for a fenced board and the ledger has a claimed task from before. Settle it with a plain row, which the ledger still takes until it is fenced (`wrk task <id> status=open`, or `status=done result=<path>`), then `wrk board init` or `wrk up`. |
| `tmux did not answer …; nothing was changed` | tmux gave an error or no answer in 15 seconds. solWrk then starts, stops and retires nothing. Run the command again; `tmux -L solwrk list-sessions` shows what tmux says. |
| `wrk claim` says `refused: … is not up` | A task is given only to a role that runs now. Start it with the command in the `next:` line. |
| `wrk claim` says `… was started by an older wrk and has no instance id` | The role was started by a `wrk` from before role instances existed, and still runs. `wrk restart <workload> <role>` once. |
| `wrk complete` says `this pane has no WRK_INSTANCE`, or `is the owner's command and is run in the owner's pane` | `complete` and `fail` are run by the Claude role that owns the task, in its own pane. A person gives a claim back with `wrk release <id> --why …`. |
| `[wrk] N unread events — run: wrk events` keeps being typed into an agent's pane | The agent has events it did not acknowledge. In its pane, `wrk events` lists them; the agent runs `wrk events --ack <id>` after it acted. From a shell you can acknowledge for it: `wrk events --workload <name>` and `wrk events --workload <name> --ack <id>`. |
| A worker died and its task stays `claimed` | No pass of `wrk reconcile` ran. Run `wrk reconcile <workload>`, and give the workload a shell role with `command: "exec wrk reconcile --watch"`. |
| A manager got no hint about an event | Hints are typed by `wrk reconcile`. Without the `recon` role they come only with `wrk up`, `restart` and `down`. A hint is typed only into a Claude role that is up. |
| `wrk task` says `this ledger is fenced, and the workload file does not say board.fenced: true` | The ledger has an `init` row and the workload file was changed back, or another workload shares the ledger. Add `fenced: true` (and `activity_hooks: true`) to the file. |
| `cannot lock: the flock command (util-linux) is not on PATH` | The board and lifecycle commands lock with `flock`. Install util-linux. |
| `refused — a workload named "…" already runs from …` | Two workload files have the same `name:`. Give one another name. |
| Two agents with the same name | Two workloads have a role with the same id. Set `name_prefix` in one of them. Until then a message to that name is not delivered: `SendMessage` answers that two agents have the name. `wrk` refuses the second one (next row). Agent names are also shared with Claude sessions that solWrk did not start; `wrk` cannot see those. |
| `wrk up` says `refused — an agent named "…" already runs in workload …` | Another workload on this host runs an agent of that name. Set a different `name_prefix` in one of the two workload files, then start the role again. A role that is already running keeps its old name until it is restarted. |
| The findings row shows no `(n unfiled)`, or a finding shows no writer | Filing is shown only when the workload has a role with the id `scribe`. The writer is the `owner` of the finding's task on the board: the file name must start with the task id, or the task's `result` must name the file. |
| A role shows `active` / `quiet`, not `working` / `idle` | The workload has no `activity_hooks: true`, or the role was started before it was set. Restart the role. Shell roles never show `working` or `idle`. |
| A role stays `working` after you pressed Esc | Claude sends no signal for an interrupted turn. The cockpit shows `idle` after the terminal stood still for 15 seconds. |
| **Open output log** is greyed out, or the log is empty | The workload file has no `output_log: true`, or the role was started before it was set: a role is logged from its next start or restart. `wrk logs` shows what is on disk. |
| A role still shows `log` after `output_log` was taken out | A running role stays logged until it is restarted or stopped. Restart it. |
| The start of an output log is missing | The log is capped by `output_log_max_kb` and keeps the newest output. The panel also shows only the newest 1 MB until you choose **Show more**. |
| The last lines before a stop are missing in an output log | After a lot of output the log is behind the terminal for a moment, and what tmux has not handed to the log yet is dropped when the session ends (**Stop role…**, `wrk down`). A role that ends by itself, and a restart, lose nothing. |
| In an output log written before 2026-11-27, a restart is drawn over the screen before it | The start line of those logs moved the cursor to the top when the log is replayed. New start lines do not. Read the old log with `less -R` on the file (`wrk logs` shows where it is), or delete it. |
| The manager waits for a worker that will never reply | An API error stopped the worker: its turn ended, or its session is paused at the dialog "Session paused". With `activity_hooks: true` the runner types a `[wrk failure] …` line into the manager's terminal (on a fenced board: writes a `role_failed` event and types the hint `[wrk] N unread events`) and the cockpit marks the worker `API error`; see [When an agent stops on an API error](workload-file.md#when-an-agent-stops-on-an-api-error). Without the hooks nothing tells the manager: turn them on and restart the roles. A paused worker stays at its dialog until you answer it or it is restarted (`wrk restart <role>`). |
| A prompt change has no effect | A prompt is read when the role starts. Restart the role. |
| An agent lost its context | `restart` starts a new Claude session. Keep what must last in files. |
| A terminal has the wrong size | Another client is attached to the same role. The size follows the client used last; click into the panel. |
| The wheel does not scroll, or text cannot be selected | The wheel scrolls tmux history. Drag to select; the selection is copied when you release the button. If the program in the terminal takes the mouse for itself, hold Shift and drag. |
| The middle button pastes nothing, or an older text | It pastes the last text selected by a plain drag (or a double or triple click) in a terminal of the cockpit, not the clipboard and not a Shift selection. For anything else use Ctrl+Shift+V. |
| Selected text is not on the clipboard | On a plain-HTTP address (`--public`) some browsers refuse the clipboard; a red note says so. Select again with Shift held, right-click the selection and choose Copy. **Copy screen** in the role's menu is another way. |
| After a search, typing in the terminal does nothing | The find bar is still open, so the terminal is in the copy mode of tmux and shows `[n/m]` at the top right. Press Esc in the find bar, or `q` in the terminal. |
| Find says `not found` in red at once, for every text | The backend is older than the page: restart the cockpit service. |
| A click on a web address opens nothing | Only `http://` and `https://` addresses open, with a plain left click (no Shift, no drag). The browser may block the new tab as a pop-up: allow pop-ups for the cockpit's address. |

## The board

| What you see | Cause and what to do |
|--------------|----------------------|
| `N malformed rows skipped` | Some lines of the ledger are not valid JSON. They are ignored. Do not write to the file by hand; use `wrk task`. A line that a writer left cut off when it died is counted here too; the row after it is not harmed. |
| `status "…" is not one of: …` | The status is not in `status_enum` of the workload file. |
| `cannot lock …: another writer held it for 30 s` | Another `wrk` command held the board's lock that long. Run the command again. The lock is a kernel lock on a file under `<state dir>/locks/`: it ends with its holder, so there is nothing to remove, and the file itself stays. |
| `wrk next` prints nothing | No task is open with all its dependencies done, or none for that front. |

## Useful checks

```
wrk ls                              # known workloads and how many roles are up
wrk status <workload>               # the board and every role
wrk status <workload> --json        # the same for a program, with instances and events
wrk events --workload <workload> --all   # every event of a fenced board, read or not
wrk reconcile <workload>            # one recovery pass now; prints what it did
tmux -L solwrk list-sessions        # the raw tmux sessions
systemctl --user status solwrk      # the service
journalctl --user -u solwrk -n 50 --no-pager
```

## What is not built or not verified

- Without `activity_hooks: true` in the workload file, the activity word comes from
  terminal output, not from Claude's own state.
- A tmux built with libutempter (tmux 3.4 on Debian and Ubuntu) sometimes does not notice
  at once that the program of a role has ended. solWrk sees this and makes tmux look again,
  so the role shows its exit code; the time of the exit is then the moment solWrk looked
  (at most one refresh interval late).
- Notifications were checked in headless Chromium with a stand-in for the browser's
  `Notification` object. That a real desktop shows them, and that a click on one brings
  the browser window to the front, depends on the browser and the desktop and was not
  checked.
- That a message from a peer wakes an idle agent, and which hooks Claude fires, was
  checked with Claude Code 2.1.332 only. A much older or newer Claude may differ.
