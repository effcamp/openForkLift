# apps/nutrition

ForkLift's food backend, from [openNutrition](https://github.com/DuarteSantos8/openNutrition) by Duarte
Santos. It is no longer an app of its own: the gym app (`apps/gym/frontend`) has the food screens, and
the gym API (`apps/gym/api`) serves the route handlers here under `/api/nutrition/v1/*`, from a bundle
that `scripts/build-api.mjs` builds. openNutrition's Next.js pages, its sign-in, admin, Web Push and
its phone shell are gone (root docs/WAVE3.md, area 9); git history has them.

What is left:

```
src/app/api/v1/   the route handlers, a function per method (the shape of Next.js route files)
src/modules/      the rules, one folder per area (diary, foods, supplements, checkin, sources, ...)
src/server/       request helpers, the caller (sessions only for the tests), rate limits, idempotency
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
