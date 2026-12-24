# MCP over HTTPS

ForkLift's MCP tools at `https://<your host>/mcp`, for AI assistants that cannot start a process on
your computer: Claude or ChatGPT on the web and phone, another machine, an agent somewhere else.
The local stdio server ([its README](../src/services/mcp/README.md)) keeps working as before.

It is an optional fourth container. It holds no data and no secret: it does not mount `./data`.
Every request carries a [scoped token](API_TOKENS.md), and every read and write goes through the
api with that token, which hands it only its categories. The tools a token cannot use are not
even listed.

## Turn it on

In `.env`:

```bash
COMPOSE_PROFILES=mcp   # starts the mcp container
MCP=on                 # tells the app to show the address in Settings
```

Then `docker compose up -d`. The web container already proxies `/mcp` to it, so whatever publishes
the app (a reverse proxy, a Cloudflare tunnel) carries it with no new route and no new port.
Without the container `/mcp` answers a JSON 503 saying MCP is not running.

## Connect an assistant

1. **Settings → Integrations → API tokens → New token.** Tick what it may see, and Change
   directly only where you want it to write (Workouts to log sessions, Plans & routines to make
   and change routines). Copy the token; it is shown once.
2. In the assistant, add a custom MCP connector with the address from that page
   (`https://<your host>/mcp`) and the header `Authorization: Bearer ogt_…`.

For a client configured by file, for example Claude Code:

```bash
claude mcp add --transport http forklift https://gym.example.com/mcp --header "Authorization: Bearer ogt_…"
```

or in a JSON config:

```json
{ "mcpServers": { "forklift": { "type": "http", "url": "https://gym.example.com/mcp",
  "headers": { "Authorization": "Bearer ogt_…" } } } }
```

### Claude, ChatGPT and Gemini: sign in with ForkLift (OAuth)

**Settings → Use your subscription** in the app walks through it with the exact address, a QR code, a
link to each app's connector page and a status that turns to "Connected via Claude" once the assistant
has used its token. Nobody pastes an API key, and no Claude or ChatGPT login ever reaches ForkLift.

Claude, ChatGPT and Gemini add a custom connector by its address and then sign in with OAuth. With
`MCP=on`, ForkLift is that sign-in: the assistant identifies itself, sends you to ForkLift, you pick
what it may see and change (the page starts at See for everything it asked for, but Off for Health data and
Cycle tracking), and it gets a
token for exactly that (listed under Settings → API tokens and Use your subscription as
"Claude (connector)", revocable there like a scoped token). Only Claude may sign in unless you say
otherwise (`OAUTH_CLIENT_HOSTS`, below).

| App | Where | Plan (as of 2026-11) |
|---|---|---|
| **Claude** (web, Desktop, mobile once added) | [Customize → Connectors](https://claude.ai/customize/connectors) → Add custom connector. Name ForkLift, the address, OAuth fields empty, then Connect. | Free (one custom connector), Pro, Max, Ultra; on Team and Enterprise an Owner adds it under Organization settings → Connectors and members connect. ([Anthropic](https://claude.com/docs/connectors/custom/add-unlisted)) |
| **ChatGPT** (web) | [Plugins](https://chatgpt.com/plugins) → + → Add custom MCP server. Name, the address, authentication OAuth, then Create. | Paid plans; Business and Enterprise workspaces decide whether members may add their own, and some plans get read tools only. ([OpenAI](https://developers.openai.com/apps-sdk/deploy/connect-chatgpt)) |
| **Gemini** (web app), where available | Settings & help → Connected apps → Add a custom app, the address. | Reported since mid-2026 for personal Google accounts on some Google AI plans and countries; Google documents only Gemini Enterprise's own route so far. |

Organisations with Claude's request-header connectors (beta) can instead put
`Authorization: Bearer ogt_…` there.

What the sign-in is, for the curious. [Better Auth](https://www.better-auth.com)'s OAuth
provider and CIMD plugins run the protocol (`src/services/api/grants.ts`, issue #240); ForkLift
keeps the routes, the consent page, which assistants may sign in, and the budgets. Checked against
[Claude's connector requirements](https://claude.com/docs/connectors/building/authentication) and
[ChatGPT's](https://developers.openai.com/apps-sdk/build/auth):

- **Discovery.** The mcp container answers an unauthenticated call with `401` and
  `WWW-Authenticate: Bearer resource_metadata="…/.well-known/oauth-protected-resource/mcp", scope="…"`
  (Claude starts sign-in from a 401 only). The protected resource document names the address you
  pasted as `resource` and ForkLift as the only authorization server, whose RFC 8414 metadata is
  also served under the OpenID Connect name.
- **Who the assistant is.** Client ID Metadata Documents (`client_id_metadata_document_supported`):
  Claude identifies itself with an https `client_id` that ForkLift fetches (public addresses only,
  no redirects, cached an hour). Only documents on `OAUTH_CLIENT_HOSTS` are fetched at all
  (`claude.ai,claude.com` by default; add `chatgpt.com` for ChatGPT). Dynamic Client Registration
  (RFC 7591) is off and not advertised unless `OAUTH_REGISTRATION=on`: anyone who can reach the
  address could register, and the MCP spec of 2026-07-28 deprecates it. Public clients only (`none`).
- **The sign-in.** PKCE with S256 only, the redirect matched exactly (a loopback one on any port,
  for Claude Code), `resource` (RFC 8707) must be this server's MCP address, a consent screen in
  the app (`#/connect/…`, signed-in only, shows the assistant and where it sends you back, and warns
  when that is a program on this computer), `iss` on every answer (RFC 9207). The consent page
  offers no more than the assistant asked for, and starts read only. An assistant you already
  allowed as much is sent straight back.
- **Tokens.** A one-time code bound to the client, the redirect and the verifier. The access
  token (`oat_…`) lives an hour; with `offline_access` (Claude asks for it because the metadata
  lists it) a refresh token (`ort_…`) comes too, and each refresh rotates it and ends the access
  token before it. A refresh token used again after a grace minute is refused. The connection ends
  when you revoke it in Settings, sign out everywhere, or after 90 days without a refresh. Only a
  hash of each token is stored, and every call looks the token up, so an ended one stops at once.
- **Revocation.** RFC 7009 at `/api/oauth/revoke`, for an assistant that disconnects: the
  connection ends with it.

**Under `BASE_PATH`.** The address is `https://<host><BASE_PATH>/mcp`, the issuer
`https://<host><BASE_PATH>`. The 401 points at the document below the prefix, and the metadata
answers at `<BASE_PATH>/.well-known/openid-configuration` as well as at the root's path-inserted
`/.well-known/oauth-authorization-server<BASE_PATH>` (when your proxy passes the root's
`/.well-known/` to ForkLift too). Pass the prefix through to ForkLift (`BASE_PATH=/gym`, [SELF_HOSTING.md](SELF_HOSTING.md#more-settings)); a proxy that strips it leaves ForkLift unaware of it, and the sign-in then names the wrong address.

**Reachable from the internet.** Claude, ChatGPT and Gemini call the connector from their own
servers, even when the chat runs on a device on your network, so `/mcp` and the token endpoints
have to be public https. Only those: the sign-in step runs in your own browser, so the app and its
sign-in can stay on a VPN (next section). A LAN-only or plain-http ForkLift still works with the
token header from a local client such as Claude Code or Claude Desktop's local servers.

### Give a connected assistant something new

What an assistant may do was settled when you connected it. To let it see Health data, or anything else that is
off:

1. ForkLift: **Settings → Integrations → API tokens**, end the assistant's connection.
2. The assistant: open the ForkLift connector and connect again (in Claude, Customize → Connectors). Remove and add the
   connector if it does not ask you to sign in.
3. On ForkLift's page, set **Health data** (and **Cycle tracking**, if you want) to *See*, and allow it.

An assistant that uses a pasted `ogt_…` token needs a new token with Health data ticked, in place of the old one.

### Keep the app on your VPN: a tunnel for `/mcp` only

The web container has a second door (`MCP_PUBLIC_PORT`, 8081), never published, that answers
`POST /mcp`, the OAuth discovery documents and `POST /api/oauth/token` and `/revoke`, and a 404 to
everything else ([nginx.conf.template](../deploy/gateway/nginx.conf.template)). It passes on fixed
addresses, without a query string; `scripts/gateway.test.mjs` starts it and checks them. The optional
`tunnel` service, a Cloudflare Tunnel, connects out to Cloudflare and serves that door at a hostname
of its own:

| Who calls it | What | Where |
|---|---|---|
| Claude's servers | `POST /mcp`, the discovery documents, `POST /api/oauth/token`, `/api/oauth/revoke` | the tunnel's hostname (`MCP_PUBLIC_URL`) |
| Your browser | `GET /api/oauth/authorize`, the consent page, sign-in, the app | `ORIGIN`, which may be VPN only |

1. In the Cloudflare dashboard (Zero Trust → Networks → Tunnels), create a tunnel and copy its
   token. Give it a public hostname, say `mcp.example.com`, with the service `http://web:8081`.
2. In `.env`:

   ```bash
   COMPOSE_PROFILES=mcp,tunnel
   MCP=on
   MCP_PUBLIC_URL=https://mcp.example.com
   TUNNEL_TOKEN=<the tunnel's token>
   ```

3. `docker compose up -d`, then add `https://mcp.example.com/mcp` as the connector's address in
   Claude. The sign-in opens ForkLift at `ORIGIN` in your browser, on the VPN.

The issuer and the resource become `MCP_PUBLIC_URL` (plus `BASE_PATH`); the authorize address stays
on `ORIGIN`. Behind the tunnel every request comes from one address, so the door passes on the one
Cloudflare names (`CF-Connecting-IP`), and the per-address budgets count callers, not the tunnel.
The door also takes 2 requests a second per caller (100 at once; an IPv6 caller is its /64), answers
429 past that, and refuses plain http. The tunnel shares a network with the web container only, so it
cannot be pointed at the database or the api.

In the Cloudflare dashboard, worth doing for the same hostname:

- **SSL/TLS → Edge Certificates**: Always Use HTTPS on, Minimum TLS Version 1.2. Both are for the whole domain.
- **Security rules → Create rule → Custom rules**: block when Hostname equals `mcp.example.com` and the
  source address is not in Anthropic's ranges (below), if only Claude uses it.
- **Security rules → Create rule → Rate limiting rules**: URI Path equals `/mcp` or starts with
  `/api/oauth/`, 50 requests in 10 seconds per IP, then Block. The free plan has one such rule, and it can
  match on the path but not on the hostname.
- Two-factor sign-in on the Cloudflare account: whoever holds it decides where the tunnel leads, and
  the tunnel can reach other devices on your network.

Cloudflare decrypts the traffic in its network, so it sees tokens and what the tools return; if
that matters to you, a reverse proxy with port 443 open to Anthropic's ranges only is the other
way (same door, no third party). Anthropic's connector traffic comes from `160.79.104.0/21` and
`153.61.216.0/21` ([current list](https://platform.claude.com/docs/en/api/ip-addresses)); those
ranges are shared by every Anthropic customer, so an allowlist is an extra layer, never the access
control.

### Ask it

"Make me three full-body routines with only bodyweight and a pull-up bar", "how did my bench go this
month", "log today: squats 3x5 at 100 kg", "I had two eggs and toast for breakfast", "did I hit my protein this week". Routines it makes appear in ForkLift at once and sync to
your phone; its writes need a token (or a sign-in) with Change directly for that category.

## What it serves

Stateless Streamable HTTP (MCP 2025-03-26 and later): `POST /mcp` with JSON-RPC, a JSON answer,
no session id, no GET stream. `GET /mcp/health` is the health check. The server's `instructions`
tell the assistant how the tools fit together: read first, find exercises with `search_exercises`,
preview writes with `dry_run`, save after the user agrees.

| Tool | Needs |
|---|---|
| list_routines, get_routine, preview_session, get_week_plan, get_programme | Plans: See |
| list_workouts, get_workout, estimate_1rm, muscle_balance | Workouts: See |
| search_exercises | Workouts or Plans: See (the library, not your data) |
| get_bodyweight | Body weight: See |
| get_measurements | Measurements: See |
| get_food_day, get_food_history, get_nutrition_targets, get_food_check_in, get_food_and_weight, get_nutrients, search_foods, match_meal, get_recipe | Nutrition: See |
| get_health_days, get_health_day, get_health_samples | Health data: See |
| get_health_overview, get_health_records | Health data or Cycle tracking: See (each its own record types) |
| log_workout | Workouts: Change directly |
| log_food, update_food_entry, delete_food_entry, create_recipe, update_recipe, create_food, correct_food, add_food_portion, set_volume_weight, name_food | Nutrition: Change directly |
| create_routine, update_routine, delete_routine | Plans: Change directly |

`log_food` saves only what it previewed: a first call answers the matched foods with a `save_key`, and
the save is the same call with that key. Anything else than what was shown is refused, and a save
sent twice logs once. `create_recipe` and `update_recipe` work the same way. Their preview names each line
whose food or amount is a guess (`guessed`) and each one without a food or an amount (`unplaced`), and a recipe with
an unplaced line can't be saved. Recipes are deleted in the app only.

`create_food`, `correct_food`, `add_food_portion`, `set_volume_weight` and `name_food` preview and save the same way. A food that
`create_food` adds can be seen by every account on the server; the other four are the user's alone, but for a correction of
a food they added themselves. Foods are deleted in the app only.

`update_routine` with `expected_revision` and `delete_routine` (which needs it, and
`confirm: true`) write over exactly the revision the user saw, or not at all: a profile that moved
comes back as a conflict to read again, never a retry against data nobody looked at.

## Security notes

- A paired session's token (the phone's) is refused here: only scoped tokens (`ogt_`) and
  connector tokens (`oat_`), so a hosted assistant never holds a full sign-in.
- The token is checked with the api on every request, so a revoked one stops at once.
- A browser page from another origin is turned away (`Origin` must be `ORIGIN` or one of
  `MCP_ALLOWED_ORIGINS`); clients that are not browsers send none.
- 30 refused requests a minute per client address, then 429. The api's own per-token limits apply
  to everything else.
- The connector sign-in's open doors, starting a sign-in, the token and revoke endpoints and
  (when on) registering a client, take 30 requests a minute per address on the api
  (`OAUTH_ANON_PER_MIN`), then 429.

## Settings of the container

| Variable | Default | |
|---|---|---|
| `MCP_PORT` | 3100 | port inside the container |
| `FORKLIFT_API_URL` | `http://api:3000` | the api inside the compose network |
| `MCP_PATH` | `/mcp` | path it answers on |
| `MCP_ALLOWED_ORIGINS` | `ORIGIN` | browser origins allowed, comma separated |
| `BASE_PATH` | empty | the subpath prefix, for the sign-in pointer of the 401 |
| `MCP_PUBLIC_URL` | `ORIGIN` | the address Claude reaches it at, for the sign-in pointer of the 401 |

The web container reads `MCP_BACKEND` (`mcp`) and `MCP_PORT` (3100) to find it, and serves the
public door on `MCP_PUBLIC_PORT` (8081). The api reads `MCP_PUBLIC_URL`, `OAUTH_CLIENT_HOSTS`
(`claude.ai,claude.com`) and `OAUTH_REGISTRATION` (`off`).
