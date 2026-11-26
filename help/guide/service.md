# Running as a service

The cockpit can run as a systemd user service named `solwrk`, so it is up after a
reboot and you do not need a terminal for it.

```
deploy/systemd/install.sh              # install and start, listening on every interface (--public)
deploy/systemd/install.sh --local      # the same, on 127.0.0.1 only
deploy/systemd/install.sh --workload F # always show this workload file (repeatable)
deploy/systemd/install.sh --no-start   # install and enable, but do not start now
deploy/systemd/install.sh --print      # show the unit and change nothing
deploy/systemd/install.sh --uninstall
```

## Before you install

- Build first: run `./install.sh` in the solWrk folder. The service starts with
  `--skip-deps`, so it never installs or builds by itself.
- Run the installer from a shell where `node`, `tmux` and `claude` are found. That
  shell's `PATH` is written into the unit, and the roles started from the cockpit get it.
- Stop a `./run.sh` that is open in a terminal. Both use the port in `.port`.

## Daily use

```
systemctl --user status solwrk
systemctl --user restart solwrk
systemctl --user stop solwrk
journalctl --user -u solwrk -n 20 --no-pager     # the sign-in link is here
```

The sign-in link is printed to the journal at every start. Treat the journal like a
password.

## What stopping does

Stopping or restarting the service never stops a role. The unit uses
`KillMode=process`, and roles started from the cockpit are placed outside the unit.
Roles stop with `wrk down`, or with **Stop** in the cockpit.

## After a change

| You changed | Do this |
|-------------|---------|
| a help page | Nothing. Open the page again. |
| a workload file, a prompt | Nothing for the cockpit. Restart the role for a prompt to take effect. |
| a settings file, in the Config view | Nothing. The change is in force at once. |
| a settings file, with another editor | `systemctl --user restart solwrk` |
| `.port` | `systemctl --user restart solwrk` |
| solWrk's own code | `npm run build`, then `systemctl --user restart solwrk` |
| the solWrk folder's location, or the `PATH` the roles need | Run `deploy/systemd/install.sh` again. |

Do not edit the unit file by hand. Run the installer again; it rewrites the unit.

`--public` means plain HTTP on the network. Read [Security](../reference/security.md)
before you use it.
