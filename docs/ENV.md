# Environment variables

Local development reads its settings from two files at the repo root:

| File | Committed | Holds |
|---|---|---|
| `.env` | yes | Every basic, non-secret default the services need to run locally. Never a secret. |
| `.env.local` | no (gitignored) | Your overrides and secrets. Wins over `.env`. Start from `.env.local.example`. |
| `.env.runner` | — | Reserved for non-secret CI overrides of `.env`; not loaded yet. Secrets come from GitHub secrets. |

## Running

```sh
pnpm install             # every service's dependencies (once per checkout, from the repo root)
pnpm dev                 # db, gym-api and gym-web together, output prefixed
pnpm dev:gym             # db + gym-api + gym-web
pnpm dev:gym-api         # one service; also dev:db, dev:gym-web
pnpm run env gym-api     # print what a service gets, secrets shown as <set>
pnpm with-env nutrition -- pnpm db:seed           # any command, with a service's env, in its folder
pnpm with-env - -- node some-script.mjs           # `-`: repo root, no service scope
pnpm compose:gym up -d --build                    # the app's Docker stack, same env (see below)
pnpm compose:gym down -v
```

With the defaults: the app is on <http://localhost:8080> (Vite, proxying `/api` to gym-api on
3000, which runs nutrition's operations too). Local data goes to `.data/`
(gitignored). `nutrition` is not a server any more: it is there for `pnpm with-env nutrition -- …`, to
run nutrition's scripts (migrate, seed, catalogue imports) against the same Postgres.

`db` is the one Postgres (docs/ARCHITECTURE.md) as a Docker container on `POSTGRES_PORT` (5433, or your
worktree's), bound to 127.0.0.1 and trusting local connections, so `GYM_API__DATABASE_URL` carries
no password. Its data stays in a volume (`<COMPOSE_PROJECT_NAME>-dev-pg19`, named for the Postgres major) between starts and goes
with `node scripts/worktree.mjs rm`. gym-api started without it waits for it, and keeps its JSON
files meanwhile.

## Precedence

Lowest first; a later layer overrides an earlier one:

1. `.env`
2. the main checkout's `.env.local`, when running from a git worktree
3. `.env.local` of this checkout
4. the shell environment (`DATA_DIR=/tmp/x pnpm dev:gym-api`)

Layer 2 is there for worktrees: put secrets in the main checkout's `.env.local` once, and every
worktree picks them up. A worktree's own `.env.local` then only needs what must differ, typically
ports, so parallel checkouts don't collide:

```sh
# .claude/worktrees/<name>/.env.local
GYM_API__PORT=3010
GYM_WEB__PORT=8090
```

Everything built from a port (`ORIGIN`, the Vite proxy target, …) follows, because values
are expanded after the layers are merged.

## Writing values

- `${NAME}` and `${NAME:-fallback}` refer to another variable. A bare `$name` is left alone.
- **Scoped names.** All services share one file, but some read the same name with different meanings
  (`PORT`, `SESSION_DAYS`, `TRUST_PROXY`, `DATABASE_URL`). `SCOPE__NAME` (double underscore) is given to
  one service as `NAME` and wins over a plain `NAME`. Scopes: `GYM_API`, `GYM_WEB`, `NUTRITION`. To
  override a scoped value, use the same scoped name; a plain `PORT` in your shell will not beat
  `GYM_API__PORT`.
- Paths (`DATA_DIR`, a `pglite:` `DATABASE_URL`) are relative to the repo root and made
  absolute before the service starts in its own folder.
- No secrets in `.env`: `pnpm test:scripts` fails if a `*_SECRET`, `*_PASSWORD`, `*_TOKEN` or
  `*_API_KEY` there has a value, or a URL carries credentials.
- No real hostnames, domains or addresses anywhere in the repo. Use `localhost` and `example.com`.

## How a service reads its settings

Each service has one `config.ts` (`src/services/api`, `src/services/mcp`), and it is the only file there
that reads `process.env`: lint refuses it elsewhere. It lists every variable with what it may be and its
default, with the helpers of `src/packages/env` (`onOff()`, `whole({ min: 1 })`, `httpOrigin()`, ...), and
it is read before the service opens anything. Food's settings are in `src/packages/env/food.ts`: the API
checks them with its own and hands them to the food bundle, and food's jobs read them by themselves.

A service that cannot start says everything that is wrong at once, never shows a secret, and exits
with code 1:

```
gym-api: cannot start, 2 settings to fix:
  DATABASE_URL  is required: the address of Postgres, like postgres://user:password@db:5432/forklift
  TRUST_PROXY   "ture" is not on or off (use 1 or 0)
```

A blank value is an unset one. For one release after 0.5.0, a wrong value of a setting outside `strict`
only warns and does what it did before (`warnOnly` in `config.ts`, #214).

The local MCP program (`src/services/mcp/index.ts`) starts without its settings and says what to set on
the first tool call, because that is what an assistant shows.

To add a setting: a line in `config.ts`, its explanation in `deploy/.env.example` (a test fails
without it, or with one that nothing reads), and a default in `.env` if development needs another one.

## What uses it, and what doesn't

- The root `package.json` scripts above, through `scripts/dev.mjs` and `scripts/env.mjs` (no
  dependencies; Node's own `util.parseEnv`).
- **Not the services' own test suites.** gym-api's tests start servers with `...process.env` and
  expect a clean environment; run them from the service folder as before (`pnpm test`).
- **Docker Compose for development**, through `pnpm compose:gym`
  (`scripts/compose.mjs`; anything after the script name goes to `docker compose`). It merges the same layers,
  takes the app's scope (`GYM_API`), and then:
  - drops names only the native dev servers use (`PORT`, `HOST`, `DATA_DIR`, `DATABASE_URL`,
    `UPLOAD_DIR`, `API_TARGET`, `API_ORIGIN`; and the gym api's `TRUST_PROXY`, which the compose file
    sets for its nginx), so the containers keep their own ports and data paths;
  - sets `ORIGIN` from `WEB_PORT`, the port the stack publishes; a fixed dev `POSTGRES_PASSWORD`
    unless you set one in `.env.local`;
  - publishes ports on `HOST` (`127.0.0.1` by default) through `PUBLISH_HOST`;
  - names the project `<COMPOSE_PROJECT_NAME>_<app>` (`forklift_gym`, or `forklift-<worktree>_gym`).

  The result is written to `.data/compose/<app>.env` and passed to Compose both as `--env-file` and
  as the services' `env_file` (`FORKLIFT_ENV_FILE`). Values that hold a `'` or a newline can't be
  passed and stop the script. The shell still wins inside Compose for the `${…}` in the compose file.
- **Not Docker Compose deployments.** Run plainly, `deploy/docker-compose.yml` reads a `.env` next to
  itself (copied from the `.env.example` beside it) and publishes on every interface.
  The API seeds the bundled food catalogue on its first start, and runs nutrition's one-off imports
  in place (`docker compose exec api node /opt/forklift-nutrition/tools/import-usda.mjs <file>`). A deployment's `.env` holds real hostnames and secrets and lives only on the
  server.
- Vite still reads `.env` files in its own folder. There are none; keep it that way and
  put settings in the root files.

## CI (later)

`.env.runner` is reserved for CI-only defaults. When CI needs it, it will slot in between `.env` and
`.env.local` in `scripts/env.mjs`, with secrets coming from GitHub secrets as environment variables
(the shell layer).
