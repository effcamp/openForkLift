# Upgrading

One-time steps between releases. Anything not listed here upgrades with `docker compose pull`
and `docker compose up -d`.

## The release after 1.3.0: no way back to an older version

It takes tables and columns out of the database that only older versions used, so 1.3.0 and older don't run on that database any more. To
go back, put back a backup of the database from before the update.

**A server from before 0.1.0** has to start 1.3.0 once before it. Newer versions no longer take in what a server kept before the profile
was in the database: openGym's and ForkLift's own profile file (`data/state-<id>.json`), and the weigh-ins, measurements and
day notes that the food part had for itself. Servers that ran any version since 0.1.0 have nothing to do.

The image of 1.3.0 is probably gone by now, since only the last two releases keep theirs. Its tag stays, so build it. Only the api is
needed. Back up the database and `data/`, bring the compose file up to date (the notes on 0.5.0 and 0.1.0 below), and run this beside it:

```sh
docker build -f deploy/docker/api.Dockerfile -t ghcr.io/effcamp/forklift-gym-api:1.3.0 'https://github.com/effcamp/openForkLift.git#v1.3.0'
FORKLIFT_VERSION=1.3.0 docker compose up -d api
docker compose logs -f api
```

Wait until the log says `records: imported the owner's profile` and `gym-api: nutrition is ready`, and, if the food part had any of the
above, `moved … of nutrition's weigh-ins, measurements and day notes into the records`. Stop the log with Ctrl+C. Then go on to the newest version, without a
`FORKLIFT_VERSION` in `.env`:

```sh
docker compose pull
docker compose up -d
```

Where that was skipped, nothing is deleted. The profile file stays where it is and the api's log says so: import it in the app as a backup, under
Settings, Data & backup. The food part's tables stay while anything is in them, but only an older version reads them, on a backup of the database
from before the update.

## The release with readable health data: a longer first start

Only with a lot of Health Connect data on the server: the new version adds a column to `health.records` when it
starts, and the app and the MCP server answer again once that is done. That took under a minute for 1.6
million records with 6 million heart rate samples, and needs as much free disk space as the table takes. Until it
is done Docker may show the api container as unhealthy; leave it running.

To let an API token or an assistant read health data, turn it on for that one:
[HEALTH_DATA.md](HEALTH_DATA.md#reading-it).

## After 0.40.2: a new compose file for the public MCP address

Optional, and only worth it with the `tunnel` profile. The images bring the rate limit by themselves;
[`deploy/docker-compose.yml`](../deploy/docker-compose.yml) adds a network of its own for the tunnel (so it
reaches the web container, not the database or the api), a locked-down mcp container and a size limit on the
logs. Replace the file, then `docker compose up -d`. Your `.env` and data stay as they are.

## After 0.6.0: make API tokens again, and connect Claude again

Scoped API tokens and assistant connections moved to Better Auth (#240). The old ones do not carry
over: make a new token in Settings → Integrations → API tokens for each program that had one, and
connect Claude (or another assistant) again. Signing in, the phone and your data are unaffected.

Two connector settings changed their default: only Claude may sign in as a connector
(`OAUTH_CLIENT_HOSTS=claude.ai,claude.com`; add `chatgpt.com` for ChatGPT), and open client
registration is off (`OAUTH_REGISTRATION=on` turns it back on). The consent page now starts read
only, and a connection lasts while it is used (90 days without use ends it) instead of a fixed
number of days.

## After 0.5.0: the compose file is at `deploy/docker-compose.yml`

It was at `apps/gym/docker-compose.yml`. The containers, volumes, ports, settings and image names are
the same, so a server that keeps its own copy of the file beside its `.env` and `data/` only changes
where it downloads the file from:

```sh
curl -fsSLO https://raw.githubusercontent.com/effcamp/openForkLift/release/deploy/docker-compose.yml
```

The old path kept a copy for a while; releases after 0.45.5 no longer have it, so a script that still
downloads from there fails until its URL is changed.

**A server that runs inside a git checkout** has its `.env` and `data/` in `apps/gym/`. Move both, or
the new file starts without them:

```sh
docker compose -p forklift down             # by name: the old file is gone after a git pull
cd apps/gym
mv .env data ../../deploy/                  # and your docker-compose.override.yml, if you have one
cd ../../deploy && docker compose up -d
```

The database is a named volume of the project `forklift`, so it needs nothing.

**The MCP server as a local process** (`node …/index.ts` in an assistant's config) is now
`src/services/mcp/index.ts` in the checkout. The one over HTTPS is not affected.

## After 0.5.0: the server checks its settings when it starts

A typo in `.env` (`TRUST_PROXY=ture`, `SESSION_DAYS=ninety`) used to be ignored without a word. Now
the api and mcp containers name every value they cannot use in their log. In this release that is a
warning and the server starts with what it used before. **A later release will not start with such a
value**, so look once after the upgrade:

```sh
docker compose logs | grep -A 20 'to fix'
```

No output means there is nothing to do. `DATABASE_URL`, which the compose file sets, `PORT`, `MCP_PORT`
and `VAPID_SUBJECT` stop the server already: it never worked with a wrong one.

## 0.5.0: update the app, the server and the MCP server together

The REST routes that the app and the MCP server stopped using are gone (`/api/me`, `/api/config`,
`/api/gym/sync`, `/api/token/*`, `/api/nutrition/v1/*` except the export, and others). Update the phone app and the server at about the same
time, whichever first. Nothing on the phone is lost in between: what you log waits there and syncs
once both are new.

- **Phone app 0.4.0 with the new server:** it signs in and syncs, but photos and videos don't
  upload until the app is updated. An app from before 0.4.0 can't talk to the new server at all.
- **MCP server:** update its image with the API's. The settings named `OPENGYM_*` are no longer
  read: rename them to `FORKLIFT_URL`, `FORKLIFT_TOKEN` and so on.
- **Your own scripts with an API token:** the calls are now `/api/trpc/tokenData.*`, with examples
  in [API_TOKENS.md](API_TOKENS.md#the-calls).

## After 0.1.0: the compose project is `forklift`, not `opengym`

0.1.0's `apps/gym/docker-compose.yml` named the project `opengym`, so Docker made the containers
`opengym-*` and the database volume `opengym_pgdata`. From the next release it is `forklift`.
A stack that already sets its own project name (`docker compose -p …`, `COMPOSE_PROJECT_NAME` in
`.env`, or a UI such as a compose manager that passes one) is not affected: skip this.

Pick one, before running `up` with the new file:

**Keep the old name.** Add `COMPOSE_PROJECT_NAME=opengym` to the `.env` next to the compose file.
Nothing moves.

**Move to the new name** (from the folder with the compose file and its `.env`):

```sh
docker compose -p opengym down                      # stops 0.1.0; volumes are kept
docker volume create forklift_pgdata
docker run --rm -v opengym_pgdata:/from:ro -v forklift_pgdata:/to alpine cp -a /from/. /to/
docker compose pull && docker compose up -d         # now runs as forklift-*
# Sign in, check your data is there, then:
docker volume rm opengym_pgdata
```

The `./data` folder is a bind mount, not a volume, so it needs nothing.

If `up` already ran under the new name before the copy, it made an empty `forklift_pgdata` and a
second stack that cannot get the port. Stop it first with `docker compose down` (no `-v`), remove
that empty volume with `docker volume rm forklift_pgdata`, then run the steps above. Never run both
stacks on the same volume at once.
