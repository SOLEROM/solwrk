# Security

A terminal in a browser is shell access as your user. The cockpit is built around that.

## What protects it

- **Loopback by default.** The cockpit listens on `127.0.0.1` only.
- **The access token.** Every API request and every WebSocket must present it. The
  browser keeps it in storage that belongs to the cockpit's own address and sends it as a
  header. No cookie is used, because cookies are shared by every port of `127.0.0.1` and
  another local web app could replay one.
- **Rate limit.** After 10 wrong tokens in one minute, all token checks are refused for
  the rest of that minute.
- **Host check.** A request must name this machine: `127.0.0.1` or `localhost`, and with
  `--public` also the machine's own addresses, its host name, and `allowed_hosts`. This
  stops DNS rebinding.
- **Origin check.** Every request that changes something, and every WebSocket, must come
  from the cockpit's own page.
- **No framing.** Other sites cannot show the cockpit in a frame, unless you list them
  under `frame_ancestors`.
- **Start and stop go through `wrk` only.** The action is one of `up`, `down`, `restart`,
  and the workload and roles are checked against the loaded workload file. Nothing from
  the browser reaches a shell command line.
- **Files are read-only and confined.** The cockpit reads only the board file and the
  declared `state` folders, after resolving symbolic links, and only inside the workload
  root. Hidden files are not served.
- **Only configuration files are written.** The Config view can save three kinds of
  file and no other: `config/solwrk.yaml` in the solWrk folder, a YAML file directly in
  `~/.config/solwrk/` (never through a symbolic link), and a workload file that the
  cockpit already lists. A workload file must be named `.yaml` or `.yml` and must lie
  outside solWrk's own config and state folders, links resolved. The token file is not a YAML file and cannot be read or
  written this way. Each save is checked first; a file that would not load is refused.
- **A new workload never replaces anything.** The Config view creates one new folder
  with one `workload.yaml`, written by solWrk from a fixed starting point. The name is
  checked, the parent folder must exist, and an existing folder is refused. Adding an
  existing file only lists it, and only if it loads as a workload.
- **A workload file decides what runs.** It holds the shell command of a shell role and
  the tools and permission mode of an agent. Whoever has the token can change it in the
  Config view. This gives no new power: the token already gives a shell.
- **Rendered Markdown is inert.** Project Markdown is shown with no scripts, no images
  and no working links. Manual pages may link to other manual pages and to web addresses.

## `--public`

`./run.sh --public` listens on every network interface. The token, Host and Origin
checks stay, but the traffic is **plain HTTP**. Anyone who can read the network sees
the token and every key you press, and anyone with the link has a shell as your user.

Use it on a network you trust. On any other network keep the default and use an SSH
tunnel:

```
ssh -L 6009:127.0.0.1:6009 <host>
```

Then open the link on your own machine.

## The sign-in link is a password

The link carries the token. It is printed to the terminal, and to the journal when the
cockpit runs as a service, and it stays in the browser history. Do not paste it into
chats, tickets or screenshots.

If it may have leaked, delete `~/.config/solwrk/token` and restart the cockpit.

## What the cockpit does not limit

An agent's own power comes from its `permission_mode` and `tools` in the workload file,
not from the cockpit. A role runs as your user, in the workload root, with your `PATH`.
Give a role only the tools it needs; see [The workload file](workload-file.md).

The same holds for a skill: its `permission_mode` and `tools` come from its `SKILL.md`,
which is a file of the solWrk folder and cannot be changed through the cockpit. A skill
cannot ask for a mode that skips permission checks. The cockpit can only start a skill
that exists in `skills/`, with parameter values checked against what the skill declares;
the values reach the agent as text in its first message, never through a shell.
