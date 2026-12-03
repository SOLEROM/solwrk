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
- **The search reads the same files, and no more.** The search across the state folders
  goes through the same checks as the file views: declared folders only, no hidden files,
  no symbolic links, text files up to 512 kB. The text searched for is never used as a
  pattern, so no input can make the backend work without end, and every count is
  bounded: the length of the text, the files and bytes read, and the lines returned. It
  needs the token like every other route.
- **Only configuration files are written.** The Config view can save three kinds of
  file and no other: `config/solwrk.yaml` in the solWrk folder, a YAML file directly in
  `~/.config/solwrk/` (never through a symbolic link), and a workload file that the
  cockpit already lists. A workload file must be named `.yaml` or `.yml` and must lie
  outside solWrk's own config and state folders, links resolved. The token file is not a YAML file and cannot be read or
  written this way. Each save is checked first; a file that would not load is refused.
  **Add a front** and **Remove front** in the tree change a listed workload file through
  the same path and the same checks. They change one list of the file, `fronts` (and
  `default_up` with it), and the name of a front is checked on the server: letters,
  digits, `-` and `_` only.
- **Team-wide actions are the runner's.** **Start all**, **Restart all** and **Stop all**
  run `wrk` with a verb from a fixed list and the file of a listed workload; nothing from
  the request reaches a shell. They need the token and this cockpit as Origin like every
  other changing route, and the backend refuses a second workload-level action on a
  workload while one runs.
- **A new workload never replaces anything.** The Config view creates one new folder
  with one `workload.yaml`, written by solWrk from a fixed starting point. The name is
  checked, the parent folder must exist, and an existing folder is refused. Adding an
  existing file only lists it, and only if it loads as a workload. Its **Browse…** picker
  lists the names of subfolders and YAML files in a folder of the host; it opens no file.
  It needs the token like every route, and gives nothing a shell from the token would not.
- **A workload file decides what runs.** It holds the shell command of a shell role and
  the tools and permission mode of an agent. Whoever has the token can change it in the
  Config view. This gives no new power: the token already gives a shell.
- **Activity hooks record no content.** With `activity_hooks: true` a role writes a time
  and one word per event (`prompt`, `tool`, `ask`, `stop`, …) to a file under
  `~/.local/state/solwrk/activity/`, readable by your user only. No prompt, tool call or
  terminal text is written, and the cockpit only reads these files. A line also holds the
  role instance (a random id), and a `fail` line the type and the first words of an API
  error.
- **Board events hold task data, outside the project.** A fenced board keeps its events in
  `~/.local/state/solwrk/events/`, in a folder only your user can open. An event names a
  task id, the roles, a result path, and the text given to `wrk fail --detail` or the
  first words of an API error. Nothing of a prompt or of the terminal is in it.
- **The ledger says who wrote a row, and does not prove it.** A row of a fenced board
  carries the role and instance from the pane's environment. That stops mistakes (an old
  session, a second claim), not a process of your own user that sets `WRK_ROLE` and
  `WRK_INSTANCE` itself, or appends to the file: every role runs as you.
- **The output log is off by default, and it records content.** With `output_log: true` in
  a workload file, everything the roles of that workload print is written to
  `~/.local/state/solwrk/logs/<workload>/<role>.log` (and `<role>.log.1`). That is the whole
  terminal output: commands, file contents an agent showed, and any password, token or key
  that appeared on the screen. Read "The output log" below before you turn it on.
- **Rendered Markdown is inert.** Project Markdown is shown with no scripts, no images
  and no working links. Manual pages may link to other manual pages and to web addresses.
- **Terminal links open only as web pages.** A click on an address in terminal output
  opens it only if it is `http:` or `https:`, in a new tab that gets no handle on the
  cockpit (`noopener`, `noreferrer`). The text of a terminal is not trusted.

## The output log

solWrk does not record terminal contents unless a workload file says `output_log: true`.
A workload without that line is not piped and gets no file. With it:

- **What is in the log:** everything each role of the workload printed, as raw terminal
  output. Treat the files like the terminals themselves: they can hold secrets. Typed keys
  are in it only where the program echoed them.
- **Where:** `~/.local/state/solwrk/logs/<workload>/<role>.log` and `<role>.log.1`, in
  solWrk's state folder (`$SOLWRK_STATE_DIR` or `$XDG_STATE_HOME/solwrk` if set). Never in
  the workload's folder, so a log cannot end up in the project's repository.
- **Permissions:** the folders are 0700 and the files 0600, set again at every start of a
  role. Only your user, and root, can read them. They are not encrypted.
- **The limit:** `output_log_max_kb` per role, 4 MB unless the file says otherwise (64 kB
  to 1 GB). The writer keeps the newest output: one current file and one predecessor, each
  at most half the limit. A role that prints without end cannot fill the disk.
- **How long it is kept:** until you delete it. `wrk down` keeps it; nothing removes a log
  by age. Delete with **Delete output log…** in the cockpit or
  `wrk logs [workload] --delete [roles…]`, or remove the folder by hand.
- **You can see it:** a logged role carries a `log` mark in the tree and its workload a
  `log` badge; `wrk up` prints `output log: ON`, `wrk status` prints `[output logged]`.
  The mark comes from tmux itself (is the pane piped?), not from the workload file, so it
  is also there for a role that is still logged after the option was taken out of the file.
- **Who can read it through the cockpit:** whoever has the token, as with the live
  terminals. `GET /api/workloads/:id/log/:role` takes a known workload and a role id
  (letters, digits, `-`, `_`), reads only the two files of that role, follows no symbolic
  link, and sends at most 8 MB, the newest first. With `--public` a log travels as plain
  HTTP like everything else.
- **How it is written:** tmux runs `runner/output-log.sh` with the file and the limit. The
  command line is built from the solWrk folder, the state folder and the two ids, each
  quoted; no text from a role or a browser is part of it.
- **In the browser:** the log is replayed into a terminal view that takes no input and has
  no link handling. It is terminal output, not HTML.

Whoever can edit the workload file can turn the log on; that is the same person who can
already change what its roles run.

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

A plain-HTTP address is also not a "secure context" for the browser. Two things are then
limited: some browsers refuse the clipboard, and no browser shows notifications. The
cockpit says so where it matters, and marks the tab title instead of notifying (see
"Notifications" in [The cockpit](../guide/cockpit.md)). Through the SSH tunnel both work.

## The sign-in link is a password

The link carries the token. It is printed to the terminal, and to the journal when the
cockpit runs as a service, and it stays in the browser history. Do not paste it into
chats, tickets or screenshots.

If it may have leaked, delete `~/.config/solwrk/token` and restart the cockpit.

## The local model server

With the model source `local` (see [Models](configuration.md#models)):

- The cockpit's backend asks the server at `local_model_url` for its list of models
  (`/api/tags`, else `/v1/models`) when a form of the Config view is opened. The address
  comes from the app settings only, never from a request, and must be a plain
  `http://host:port` or `https://host:port`. Only names, sizes and parameter counts are
  taken from the answer.
- A role sends its whole conversation to that server instead of to Anthropic: the
  prompt, the files it reads and the output of its tools. Point `local_model_url` at a
  server you run yourself. The default is this host.
- The token the role sends to the server is the fixed word `ollama`. It protects nothing.

If the cockpit is started with `ANTHROPIC_API_KEY` in its environment, the backend also
asks Anthropic's API for the list of models when a form is opened. The key is sent to
Anthropic only and is never part of an answer to the browser. Without the key nobody is
asked.

## What the cockpit does not limit

An agent's own power comes from its `permission_mode` and `tools` in the workload file,
not from the cockpit. A role runs as your user, in the workload root, with your `PATH`.
Give a role only the tools it needs; see [The workload file](workload-file.md).

The same holds for a skill: its `permission_mode` and `tools` come from its `SKILL.md`,
which is a file of the solWrk folder and cannot be changed through the cockpit. A skill
cannot ask for a mode that skips permission checks. The cockpit can only start a skill
that exists in `skills/`, with parameter values checked against what the skill declares;
the values reach the agent as text in its first message, never through a shell.
