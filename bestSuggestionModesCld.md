# Claude settings a solWrk host needs

For the agent that sets up solWrk on a new host. solWrk does not carry the agents'
messages; they go through Claude Code's own `SendMessage`. Whether a message wakes the
receiving agent or waits for a human is decided by Claude Code settings on the host, not
by solWrk. Apply the steps below once per host and per user account that runs workloads.

Checked on Claude Code 2.1.333 (2026-12-01). Re-check the setting names on a much newer
version.

## The symptom this prevents

An agent's pane shows this and the agent does not act:

```
● Held peer message — from uds:/run/user/1000/cc-socks/<pid>.sock [verified pid <pid>]
  (peer claims name: <name>) … not delivered to Claude (1 held). The sending session's
  permission mode class doesn't match this session's. Review it below, or set
  "crossSessionInbound" to "accept".
```

The workload then stalls until a human approves the message in that pane.

## Why it happens

Claude Code puts every session in one of two permission-mode classes:

| class | permission modes |
|---|---|
| prompting | `default`, `acceptEdits`, `plan` |
| bypass | `bypassPermissions` (also `--dangerously-skip-permissions`) |

While `crossSessionInbound` is unset, a peer message is delivered on its own only when
the sender and the receiver are in the same class. A message from the other class is held
for review.

solWrk rejects a workload file that mixes `permission_mode` values
(`shared/src/spec.ts`, "mixes permission modes"), but that check cannot see:

- a `claude_command` or `SOLWRK_CLAUDE` wrapper that adds its own bypass flag (common
  for wrappers that start a non-Anthropic model);
- a role in one workload that messages a role in another workload;
- a session a human started by hand, or switched with Shift+Tab after launch.

## Step 1 (required): accept peer messages

Set `crossSessionInbound` to `accept` in the user settings file, keeping every other key:

```sh
f=~/.claude/settings.json
[ -f "$f" ] || echo '{}' > "$f"
jq '.crossSessionInbound = "accept"' "$f" > "$f.tmp" && mv "$f.tmp" "$f"
jq -e '.crossSessionInbound' "$f"      # must print "accept"
```

The values are `accept` (deliver), `hold` (park for review) and `refuse` (opt the session
out). An explicit value wins over the class rule.

Put it in the user file, not in the repo's `.claude/settings.json`: workloads run in many
folders and the setting must hold in all of them. Restart agents that were already
running.

**What you give up:** a bypass session can now wake and instruct a prompting session with
no human review. That is the intended behaviour for an unattended team; on a host where
you do not want it, leave the key unset and follow step 2 strictly instead.

## Step 2 (recommended): keep one class anyway

The setting hides a mismatch; it does not remove it. Keep the team in one class so the
agents also have the same power:

- Use one `permission_mode` for all Claude roles of all workloads that talk to each
  other. The default is `acceptEdits`.
- A `claude_command` / `SOLWRK_CLAUDE` wrapper must pass `--permission-mode` through and
  must not add `--dangerously-skip-permissions` on its own.
- Give every workload its own `name_prefix`. Two agents with one name make `SendMessage`
  fail ("2 agents are named …"), which looks like a lost message too.

## Step 3 (only if a role runs in bypass mode)

A first bypass start shows a confirmation dialog that blocks an unattended launch. Accept
it once by hand in a terminal on the new host (this writes
`skipDangerousModePermissionPrompt: true` to the user settings), then start the workload.

## Check the result

1. Start a workload with two Claude roles and let one message the other while it is idle.
   The receiver must start a turn with no "Held peer message" banner.
2. If a banner still shows, compare the two launch lines and look for a mode or bypass
   flag that differs:

   ```sh
   tr '\0' ' ' < /proc/<sender pid>/cmdline; echo
   tr '\0' ' ' < /proc/<receiver pid>/cmdline; echo
   ```

   The sender's pid is in the banner. Also confirm step 1 landed in the settings file of
   the user the agents run as.

## Undo

```sh
jq 'del(.crossSessionInbound)' ~/.claude/settings.json > ~/.claude/settings.json.tmp \
  && mv ~/.claude/settings.json.tmp ~/.claude/settings.json
```
