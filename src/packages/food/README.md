# food

ForkLift's food backend, from [openNutrition](https://github.com/DuarteSantos8/openNutrition) by Duarte
Santos ([notices](../../../licenses/openNutrition.md)). It is not a server: the API
(`src/services/api`) runs its operations as the `food.*` tRPC procedures, from a bundle that `build.mjs`
makes.

```
ops.ts        every operation the app calls, held to the contract in src/packages/contract/food
export.ts     the food export (JSON or CSV), the one answer that is a file
modules/      the rules, one folder per area (diary, foods, supplements, checkin, sources, ...)
server/       errors and what they tell the caller, rate limits, retry keys, config
db/           the Drizzle schema (the food tables of the shared Postgres)
migrations/   its migrations (roll forward only)
lib/          pure helpers (units, dates, the maths behind targets)
jobs/         migrate, seed and the catalogue imports
test/         Vitest, on an in-memory PGlite
```

The foods and supplement labels it starts with are in `catalogue/foods/`
([docs/FOOD_DATA.md](../../../docs/FOOD_DATA.md)).

## Commands

From this folder, or from the root with `pnpm -C src/packages/food …`:

| Command | What it does |
| --- | --- |
| `pnpm test` | unit and integration tests, no network |
| `pnpm typecheck` | TypeScript |
| `pnpm build` | the bundle the API loads (`dist/`). `pnpm dev:gym` and the API's tests run it; restart the API after a change here |
| `pnpm db:generate` | a migration, after editing `db/schema.ts` |

The jobs need the dev database, so they run through the root's env loader (docs/ENV.md):

| Command | What it does |
| --- | --- |
| `pnpm with-env nutrition -- pnpm db:migrate` | apply migrations (the API also does at start) |
| `pnpm with-env nutrition -- pnpm db:seed` | the bundled foods and labels; safe to run again |
| `pnpm with-env nutrition -- pnpm import:usda <file>` | a USDA FoodData Central download |
| `pnpm with-env nutrition -- pnpm import:off <file> --country=switzerland` | an Open Food Facts export |
| `pnpm with-env nutrition -- pnpm import:dsld --query="creatine"` | NIH supplement labels |

Importing again updates records and never duplicates them.

## Adding an operation

Add it to the contract first (`ops.ts` for its types, `schemas.ts` for its input), then to
`src/services/api/trpc/food/`, then here in `ops.ts`, over a service in `modules/` that takes
`(db, user, input)`. `pnpm typecheck` says what is missing. Training and body data come from the gym's
records through `useTrainingSource` and `useBodySource`, which the API sets.
