# openForkLift

ForkLift is one Android app for lifting and food. It is built from forks of two AGPL-3.0 projects by
Duarte Santos, openGym and openNutrition, and keeps their copyright and licence notices:

| Path | Upstream | Remote |
|---|---|---|
| `apps/nutrition/` | [DuarteSantos8/openNutrition](https://github.com/DuarteSantos8/openNutrition) | `upstream-nutrition` |
| `apps/gym/` | [DuarteSantos8/openGym](https://github.com/DuarteSantos8/openGym) | `upstream-gym` |

Each app was imported with `git subtree --squash`, so upstream history is not in this repo; a single
squash commit records which upstream commit was imported.

## Layout

```
apps/nutrition/   openNutrition's food backend (route handlers, Drizzle), served by the gym API
apps/gym/         openGym (api, frontend, web, mcp, …)
packages/         shared code: the database (`db`), the test Postgres
deploy/           the Dockerfiles and the nginx config of the web image
```

The repo is one [pnpm](https://pnpm.io) workspace (`pnpm-workspace.yaml`) with one `pnpm-lock.yaml`.
The images are built from `deploy/docker/`. npm and yarn are blocked: see
[docs/DEV_ENVIRONMENT.md](docs/DEV_ENVIRONMENT.md#pnpm).

## Running locally

```sh
npm install -g pnpm                    # once per machine; pnpm then uses the version in package.json
pnpm install                           # every app's dependencies, from the repo root
cp .env.local.example .env.local       # optional: your overrides and secrets
pnpm dev                               # gym (http://localhost:8080) and nutrition (http://localhost:3001)
```

Settings come from `.env` (committed, no secrets) with `.env.local` (gitignored) on top. See
[docs/ENV.md](docs/ENV.md).

## Pulling upstream changes

```sh
git subtree pull --prefix apps/nutrition upstream-nutrition main --squash
git subtree pull --prefix apps/gym       upstream-gym       main --squash
```

Commit your own changes before pulling. Conflicts get resolved like a normal merge. Keeping local
edits inside `apps/*` small and well separated makes these pulls easier.

## License

AGPL-3.0 (see [LICENSE](LICENSE) and [NOTICE.md](NOTICE.md)).
