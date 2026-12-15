# apps/nutrition

ForkLift's food backend, from [openNutrition](https://github.com/DuarteSantos8/openNutrition) by Duarte
Santos. It is no longer an app of its own: the gym app (`src/apps/client`) has the food screens, and
the gym API (`src/services/api`) runs the operations here as its `food.*` tRPC procedures, from a bundle
that `scripts/build-api.mjs` builds. openNutrition's Next.js pages, its sign-in, admin, Web Push and
its phone shell are gone (root docs/WAVE3.md, area 9); git history has them.

What is left:

```
src/ops.ts        every operation the app calls, held to the contract in src/services/api/trpc/food
src/export.ts     the food export (JSON or CSV), the one answer that is a file
src/modules/      the rules, one folder per area (diary, foods, supplements, checkin, sources, ...)
src/server/       errors and what they tell the caller, rate limits, retry keys, config
src/db/           the Drizzle schema (nutrition's tables in the shared Postgres); migrations in drizzle/
src/lib/          pure helpers (units, dates, the maths behind targets)
scripts/          the API bundle, migrate, seed and the catalogue imports
seed/             bundled open food data (USDA Foundation Foods, NIH DSLD labels)
tests/            Vitest unit and integration tests on an in-memory PGlite
```

Running and testing: [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md). The food data and its licences:
[docs/data-sources.md](docs/data-sources.md) and [NOTICE.md](NOTICE.md).

## Licence

GNU AGPL v3.0 or later ([LICENSE](LICENSE)). openNutrition, Copyright (C) 2026 Duarte Santos; the
permissions and the food data licences are in [NOTICE.md](NOTICE.md).
