# openForkLift

ForkLift is one Android app for lifting and food, with a small server you run yourself. It works offline
and syncs when it can reach the server.

It is built from forks of two AGPL-3.0 projects by Duarte Santos,
[openGym](https://github.com/DuarteSantos8/openGym) and
[openNutrition](https://github.com/DuarteSantos8/openNutrition), and keeps their copyright and licence
notices.

- **Run a server:** [docs/SELF_HOSTING.md](docs/SELF_HOSTING.md). Updating one:
  [docs/UPGRADING.md](docs/UPGRADING.md).
- **Get the app:** the APK on the [latest release](https://github.com/effcamp/openForkLift/releases/latest).
- **All guides:** [docs/README.md](docs/README.md).

## The repo

```
src/apps/       client (the app: React, Vite), android (its Capacitor shell)
src/services/   api (sign-in, sync, food), mcp (tools for AI assistants)
src/packages/   core (training rules), contract, food, db, test-postgres
deploy/         docker-compose.yml, the Dockerfiles, the nginx gateway
catalogue/      exercise and food data
scripts/        repo tooling
docs/           guides, design notes, measurements
e2e/            browser tests
```

[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) shows how the parts fit together, and
[CLAUDE.md](CLAUDE.md#where-things-live) where a change goes.

## Running it locally

Needs Node 26, Docker (for Postgres) and [pnpm](https://pnpm.io); npm and yarn are blocked in the repo
([why](docs/DEV_ENVIRONMENT.md#pnpm)).

```sh
npm install -g pnpm        # once per machine; pnpm then uses the version in package.json
pnpm install               # from the repo root
pnpm dev                   # Postgres, the API and the app on http://localhost:8080
```

Settings come from `.env` (committed, no secrets) with your `.env.local` on top: [docs/ENV.md](docs/ENV.md).

## License

AGPL-3.0 (see [LICENSE](LICENSE) and [NOTICE.md](NOTICE.md)).
