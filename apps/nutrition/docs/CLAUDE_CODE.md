# Meal photos through Claude Code (your own Claude plan, no API key)

If you run your own openNutrition server and have a Claude plan (Pro or Max), your photos can be
read by Claude Code on that server. Nothing extra to pay, no API key.

## What it is, and who it is for

[Claude Code](https://code.claude.com) is Anthropic's own program. You install it on your server
and sign in to it yourself, with your own Claude account. Beside it runs a small service from this
repository, the bridge (`scripts/claude-code-bridge.mjs`). When you take a meal photo,
openNutrition hands it to the bridge, the bridge asks the unmodified `claude` program, and the
answer comes back. openNutrition never sees or stores your Claude login.

**It is for your own photos only.** Anthropic's terms say each person has to use their own
credentials, and that one person's plan may not be passed on to others
([Authentication and credential use](https://code.claude.com/docs/en/legal-and-compliance)). So
openNutrition uses the bridge only for the account that switched it on, and for the other
accounts on the server that this admin switches on as their own (a second login, a test
account). Everyone else on your server keeps the server's normal provider (Ollama, or an API
key). Do not switch on accounts that belong to other people.

People without a server (the Android app's "Use on this phone only") cannot use this: there is
nowhere for Claude Code to run. They put in an API key instead.

## Set it up

1. On the server, as the user that will run the bridge: install Claude Code, run `claude`, and
   sign in with `/login`.
2. Make a secret and start the bridge:
   ```sh
   openssl rand -hex 24          # the secret
   CLAUDE_CODE_BRIDGE_SECRET=<secret> CLAUDE_CODE_BRIDGE_HOST=<address> node scripts/claude-code-bridge.mjs
   ```
   `CLAUDE_CODE_BRIDGE_HOST` is the address the openNutrition server reaches it at: `127.0.0.1`
   when both run on the same machine without Docker; with Docker the host's address on the
   Docker or home network. Never an address the internet can reach. Keep it running with systemd
   (an example unit is at the end).
3. In openNutrition, as the admin: Settings, AI meal photos, **Claude Code on this server**.
   Switch it on, put in the bridge's address (`http://<address>:8788`) and the secret, save. The
   page tells you whether the bridge answers.

From then on your photos go through Claude Code. The other settings on that page stay as they
are and apply to everyone else.

If you have more than one account on the server, the same section then lists the other accounts
under **My other accounts on this server**. Switch on the ones that are yours. Only the admin
who connected Claude Code sees and changes this list; switching Claude Code off empties it.

## What the bridge does with a photo

It writes the photo into an empty temporary folder and runs

```
claude -p "<what to look for>" --tools Read --allowedTools Read --restricted
       --strict-mcp-config --no-session-persistence --output-format json --json-schema <schema>
```

in that folder: Claude Code may only read, only in that folder, without your own settings, hooks
or MCP servers, and keeps no session. The folder is deleted afterwards. The bridge only answers
requests that carry the secret, takes at most two photos at a time, and has no other function.

Options (environment): `CLAUDE_CODE_BRIDGE_PORT` (8788), `CLAUDE_CODE_BIN` (`claude`),
`CLAUDE_CODE_MODEL` (your Claude Code's default; `sonnet` is quicker), `CLAUDE_CODE_TIMEOUT_MS`
(120000).

## When it does not work

The app says which it is: the bridge is not running or not reachable, the secret differs, Claude
Code is signed out on the server (`claude`, `/login` again), or your plan has reached its limit
for now (wait, or add a food by hand).

## systemd

```ini
[Unit]
Description=openNutrition: Claude Code bridge (photo analysis with the owner's Claude plan)
After=network-online.target

[Service]
EnvironmentFile=/etc/opennutrition/claude-code-bridge.env
ExecStart=/usr/bin/node /opt/opennutrition/scripts/claude-code-bridge.mjs
Restart=on-failure
User=<the user signed in to Claude Code>

[Install]
WantedBy=multi-user.target
```
