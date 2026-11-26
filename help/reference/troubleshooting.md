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
| The Help view says no pages were found | The `help/` folder of solWrk is missing or empty. |

## Roles

| What you see | Cause and what to do |
|--------------|----------------------|
| A role is **exited** right after start | Open its panel and read the last lines. A common cause is that `claude` is not on `PATH`: the pane then says so. |
| `"claude" is not on PATH` under the service | Run `deploy/systemd/install.sh` again from a shell where `claude` is found. Its `PATH` is written into the unit. |
| Two agents with the same name | Two workloads have a role with the same id. Set `name_prefix` in one of them. |
| A prompt change has no effect | A prompt is read when the role starts. Restart the role. |
| An agent lost its context | `restart` starts a new Claude session. Keep what must last in files. |
| A terminal has the wrong size | Another client is attached to the same role. The size follows the client used last; click into the panel. |
| The wheel does not scroll, or text cannot be selected | The wheel scrolls tmux history. Hold Shift and drag to select. |

## The board

| What you see | Cause and what to do |
|--------------|----------------------|
| `N malformed rows skipped` | Some lines of the ledger are not valid JSON. They are ignored. Do not write to the file by hand; use `wrk task`. |
| `status "…" is not one of: …` | The status is not in `status_enum` of the workload file. |
| `could not lock …` | A writer died and left `<board file>.lock`. Remove that file if no `wrk task` is running. |
| `wrk next` prints nothing | No task is open with all its dependencies done, or none for that front. |

## Useful checks

```
wrk ls                              # known workloads and how many roles are up
wrk status <workload>               # the board and every role
tmux -L solwrk list-sessions        # the raw tmux sessions
systemctl --user status solwrk      # the service
journalctl --user -u solwrk -n 50 --no-pager
```

## What is not built or not verified

- The activity word comes from terminal output, not from Claude's own state.
- With tmux 3.4 an exited role is sometimes shown without its exit code.
- Whether an idle agent started this way is always woken by a message from a peer has
  not been verified on every host.
