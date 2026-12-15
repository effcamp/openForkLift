# Development

Nutrition's handlers run inside the gym API, so there is no nutrition server to start: `pnpm dev:gym`
from the repo root builds the bundle (`scripts/build-api.mjs`) and serves it under
`/api/nutrition/v1/*` (root docs/ENV.md). Restart the gym API after changing a handler.

From the repo root (pnpm only, one workspace):

| Command | What it does |
| --- | --- |
| `pnpm -C apps/nutrition test` | unit and integration tests (Vitest, in-memory PGlite, no network) |
| `pnpm -C apps/nutrition typecheck` | TypeScript over `src`, `scripts` and `tests` |
| `pnpm -C apps/nutrition build:api` | the bundle the gym API loads (`dist/api.mjs` and the migrations) |
| `pnpm -C apps/nutrition db:generate` | a migration after editing `src/db/schema.ts` (roll forward only) |
| `pnpm with-env nutrition -- pnpm db:migrate` | apply migrations to the dev Postgres (the gym API also does on start) |
| `pnpm with-env nutrition -- pnpm db:seed` | the bundled foods and supplement labels (safe to rerun) |
| `pnpm with-env nutrition -- pnpm import:usda <file>` | USDA FoodData Central JSON download |
| `pnpm with-env nutrition -- pnpm import:off <file> --country=switzerland` | Open Food Facts JSONL export |
| `pnpm with-env nutrition -- pnpm import:dsld --query="creatine"` | NIH supplement labels |

All importers upsert by `(source, source_id)` and record a row in `import_runs`; rerunning updates
records instead of duplicating them. In a deployment the same jobs are bundled into the gym API image
(`/opt/forklift-nutrition/tools/*.mjs`): `docker compose exec api node /opt/forklift-nutrition/tools/import-usda.mjs <file>`.
The API seeds the bundled catalogue (`seed/`) by itself on its first start in the image.

What the app calls is an operation in `src/ops.ts`, over the `src/modules/*` services that take
`(db, user, input)`. Route handlers stay thin: they parse with Zod and run the operation; the gym API's
`food.*` tRPC procedures run the same one through the bundle. The inputs' schemas and the answers'
types are the contract in `apps/gym/api/trpc/food/` (imported as `@contract/*`): a new operation goes
into its `ops.ts`, `schemas.ts` and `router.ts`, then here, and `pnpm typecheck` says what is missing. In the one API the caller is the owner the gym API signed in
(`src/server/host.ts`, `modules/account/local.ts`); the tests sign in with a session cookie
(`tests/helpers.ts`). The training and body data come from the gym's records through
`useTrainingSource` and `useBodySource`, which the gym API sets.
