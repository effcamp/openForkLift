# Dev and test environment

Several agents (and people) work in this repo at the same time, each in its own git worktree under
`.claude/worktrees/` (see CLAUDE.md). This page explains how their dev servers, Docker stacks and tests
stay out of each other's way.

## One command per worktree

```sh
node scripts/worktree.mjs new <name> <type>/<topic> [--no-media] [--install <dirs>|all]
node scripts/worktree.mjs env          # inside a worktree made some other way
node scripts/worktree.mjs list         # worktrees, their port blocks, their running containers
node scripts/worktree.mjs rm <name>    # containers + volumes + worktree + port slot (+ branch if merged)
```

`new` branches from a fresh `origin/main`, then writes a managed block at the top of the worktree's
`.env.local` (gitignored). Anything you write below the block is kept and wins over it.

- `--no-media` leaves out `apps/gym/catalogue/media` (216 MB of exercise images) with a sparse
  checkout, which takes a worktree from about 375 MB to about 145 MB. Use it unless the task touches
  exercise media; the gym dev server can proxy media from elsewhere with `MEDIA_TARGET`.
- `--install` runs `npm ci --prefer-offline` in the listed folders (`gym`, `gym-api`, `gym-frontend`,
  `gym-mcp`, `nutrition`). npm's cache in `~/.npm` is shared by every worktree, so after the first install
  it is mostly a copy from disk.

## What each worktree gets

**Ports.** The main checkout (slot 0) keeps every app's defaults. Worktree slot _n_ owns
`20000 + 100n` to `20000 + 100n + 99`, at fixed offsets:

| Variable | Offset | Used by |
|---|---|---|
| `WEB_PORT` | +0 | gym web, published by `apps/gym/docker-compose.yml` |
| `APP_PORT` | +1 | nutrition app, published by `apps/nutrition/docker-compose.yml` |
| `GYM_API__PORT` | +2 | gym api run natively (reaches it as `PORT`) |
| `GYM_MCP_PORT` | +3 | gym mcp run directly |
| `GYM_WEB__PORT` | +10 | gym frontend dev server (Vite) |
| `NUTRITION__PORT` | +11 | nutrition dev server (Next.js) |
| `E2E_PORT` | +20 | nutrition Playwright app server |
| `MOCK_OFF_PORT`, `MOCK_OPENGYM_PORT` | +21, +22 | nutrition Playwright stand-ins |
| `POSTGRES_PORT` | +30 | a Postgres published to the host, if a stack needs one |

A `SCOPE__NAME` variable reaches that one service as `NAME` (see docs/ENV.md), and `.env` derives
`ORIGIN` and `APP_URL` from these ports. Slots are recorded in
`.git/forklift-worktrees.json` (shared by all worktrees, never committed) under a lock, so two agents
creating worktrees at once can't get the same slot.

**Docker.** `COMPOSE_PROJECT_NAME=forklift-<name>` gives each worktree its own containers, named
volumes (the Postgres data) and network. Compose reads it from `.env.local` as long as that file is
passed with `--env-file` after `.env`. The gym stack's `./data` bind mount is already per worktree,
since it's a path inside the checkout. `rm` finds everything by the compose project label, so it cleans
up even if the compose files changed since the stack started.

**Test databases.** Tests that need Postgres use `packages/test-postgres`:

```js
import { startPostgres } from '@forklift/test-postgres'
const pg = await startPostgres()   // postgres:17-alpine on a random port; pg.url to connect
await pg.stop()                    // optional: Testcontainers' Ryuk removes it when the run ends
```

Each run gets a fresh database on its own port, so test runs never collide, whichever worktree they
start from. It needs nothing but Docker.

## Limits

- **Memory.** The dev machine has about 10 GB of RAM. A full stack with a browser (Next.js dev server,
  Vite, Postgres, Chromium) takes roughly 1.5 to 2 GB, so about 3 or 4 agents can run the whole app at
  the same time. Many more can run unit tests or Testcontainers at once. Stop your stack when you're done.
- **Ports bind to every interface** in the upstream compose files. Use `127.0.0.1` for anything you
  start yourself.

## Why no devcontainers (for now)

Decided 2026-12-13. The dev machine is already an isolated, disposable environment with Docker, so a
devcontainer would add little. It would add Docker-in-Docker (or socket mounting) for Testcontainers and
a separate `node_modules` per container. Worktrees also fit badly, because a worktree's `.git` file points
at the main checkout, outside the container's mount. Revisit if someone wants to open the repo in VS Code
or Codespaces from another machine.
