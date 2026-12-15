# apps/gym

The gym app, forked from openGym: a React + Vite frontend (`frontend/`, with the Capacitor Android
shell in `frontend/android/`), a plain `node:http` API (`api/`), the nginx web image (`web/`), the
exercise catalogue (`catalogue/`) and an optional MCP server (`mcp/`). It is upstream reference code
that ForkLift replaces part by part (root CLAUDE.md, PLAN.md *Phases*), so don't polish code that a
phase is about to delete. Upstream's own docs (`docs/`, `CONTRIBUTING.md`, README) still describe
openGym, including parts ForkLift has removed (iOS, watch apps, the AI Coach, the self-updater);
trust the code over them. For people, `apps/gym/docs/ARCHITECTURE.md` maps the code.

## Commands

pnpm only, from the repo root workspace (`pnpm install` at the root once). Run services with the
root `pnpm dev:gym*` / `pnpm compose:gym` scripts so the env files and your worktree's ports load
(root docs/ENV.md).

```sh
# frontend (apps/gym/frontend): inner loop first, full run once before you push
pnpm test:changed                     # or test:related <files>, test:watch
pnpm exec vitest run src/lib/x.test.js -t "name"
pnpm test                             # whole suite (about 2 min)
pnpm test:tz [files]                  # the same in UTC, America/Halifax and Australia/Lord_Howe
pnpm typecheck                        # tsc over the .ts/.tsx files
pnpm build:mobile                     # then gradle: root docs/DEV_ENVIRONMENT.md

# api and mcp
cd apps/gym/api && pnpm test          # node --test
cd apps/gym/mcp && pnpm test

# from apps/gym
node scripts/catalogue/build.mjs --check       # when you touch the catalogue (the Release workflow runs it too)
node frontend/scripts/source-strings.mjs      # every string the app shows; --files says where
```

Lint and format from the repo root (root docs/LINTING.md): `pnpm lint` (Oxlint, against its
baseline) and `pnpm format` (Biome formats the TypeScript files). JavaScript files aren't formatted
yet: there, match the surrounding code's style. Everywhere, match its naming and comment density.

## Rules that the code won't tell you

- **No exercise media.** Upstream's stills and animations are licensed from Gym visual for openGym
  only, so ForkLift removed them (and scrubbed them from git history) and the code that showed them:
  a search button looks an exercise up on the web instead (#163). Never add exercise media to the
  repository, an image or a build, and never feed such media to an AI tool.
- **Training logic is a pure helper with a unit test beside it.** Anything that decides what you lift
  next or reads a logged session back (progression, 1RM, finishing a workout) lives in
  `frontend/src/lib/` with a same-folder `*.test.js`.
- **Code that exists twice on purpose.** The API image can't import the frontend, so some rules are
  hand-copied; change both sides together: `lib/nudge.ts` and `api/nudge.ts`, `lib/queue.ts` and
  `api/queue.ts` (mirrored test cases only), and the workout card's buttons in
  `android/.../WorkoutCard.java` and `lib/live-glance.ts`.
- **Generated files.** `lib/exercises-data.js`, `instr/` and `exercise-desc/` come
  from `catalogue/` via `scripts/catalogue/build.mjs`; edit the catalogue, never the output.
- **API routes.** `api/server.ts` dispatches through a `routes` object keyed `'METHOD /path'`; a new
  route also goes into `api/openapi.yaml` (`openapi-routes.test.js` compares them). The same
  operations are tRPC procedures (`api/trpc/router.ts`, Zod inputs in `trpc/schemas.ts` with a
  `.describe()` on every field). An operation is written once, in server.ts's `ops`, and refuses
  with an `HttpError` (`api/http-error.ts`); its REST route and its procedure both call it. A new
  API call gets a procedure; a REST route only if an existing client needs one.
- **The app's calls to the API.** Screens ask through TanStack Query: `useQuery(trpc.tokens.list.queryOptions())`
  from `frontend/src/lib/query.ts` (defaults, the account's cache, what is asked again); code outside
  React calls `trpcClient` (`lib/trpc.ts`). Both send over `lib/api.ts`, so errors have `status` and
  `code` as `api()`'s do. `{ context: { alone: true } }` keeps a call out of a batch. `orRest`
  asks the REST route of a server from before tRPC: for starting, signing out and calls whose failure
  nobody sees. The REST routes that stay REST (sign-in, OAuth, media, the food export) are called with `api()`, inside a query's `queryFn`
  on a screen. Query keys starting with `'gym'` mirror the on-device training log. Types come from the
  API's source, so `apps/gym/api` must be there to type-check the frontend, not to build it.
  In food, a write then says what it changed (`diaryChanged`, `libraryChanged`, ... in
  `lib/food-queries.ts`), and diary writes go through `diary.*` in `store/useFood.ts`, which keeps
  them when there is no connection. Tests answer calls with `test-utils/trpc.ts` or `food-server.ts`.
- **Sync.** The server keeps the profile as records in Postgres (root docs/WAVE3.md, `packages/db`);
  a device pushes the records it changed and pulls those written since its cursor, the only sync
  there is (`/api/data` and the state files are gone). The app's two calls are in
  `frontend/src/lib/sync-transport.ts`: the `sync.push` and `sync.pull` procedures, or
  `/api/gym/sync` on a server from before tRPC. A new
  top-level field of the profile is a `setting` record, a new keyed map needs its kind in
  `packages/db/src/records.ts`. The server's readers (reminders, the nudge check, media) read the
  profile from the records (`api/records.ts` `cachedProfile`); the API token routes and the MCP
  server read and write records too.
- **Gym records in screens.** Workouts, routines, weigh-ins and measurements are read with the hooks
  of `frontend/src/store/gym-records.ts` (`useWorkouts()`, ...) and edited with its
  `editGymRecords()`. They are TanStack Query queries over the store, which stays the truth, offline
  included: no fetching, invalidating or retrying them, and no Query mutation around an edit. A
  helper that takes the whole profile still gets `S`, and so does the workout being logged
  (`S.active`).
- **Data from outside the running app is checked** (`frontend/src/lib/saved-data.ts`, Zod Mini): the
  saved copy, the phone's file, a kept copy, a backup and the records a pull brings. What fits passes
  as the same object; a broken record is mended or left out, its original kept for Settings, Data &
  backup (`lib/set-aside.ts`), and never sent as a deletion (`unread` in `lib/record-sync.ts`). A new
  list or map of the profile gets its shape there; a small JSON key of its own in localStorage is read
  with `lib/stored.ts`. Import `zod/mini`, never `zod` or an API schema, in the app: all of Zod is 98 KB gzipped.
- **Sign-in.** One owner and one password (root docs/WAVE2_DESIGN.md): a browser gets a session
  cookie, the phone app a device token (`/api/login/device`); both are rows in `db.sessions`
  (`api/sessions.ts`), kept in Postgres `core.sessions` like the rest of the server's state. There
  are no passkeys, pairing codes or device links any more, whatever upstream's docs say.
- **Postgres.** The API needs `DATABASE_URL` (`pnpm dev:gym` starts one; `pnpm dev:db` alone). Its
  tests start one per run (`packages/test-postgres/shared.ts`) with a database per server started,
  so Docker must be running; `readServerDb(dataDir)` in `api/test/helpers.mjs` reads what a server saved.
- **Nutrition in this API.** `/api/nutrition/v1/*` runs nutrition's own route handlers from a bundle
  (`api/nutrition.ts`, built by `apps/nutrition/scripts/build-api.mjs`; `pnpm test` and `pnpm dev:gym-api`
  build it). Change those handlers in `apps/nutrition`, not here. What the app calls is one operation
  each in `apps/nutrition/src/ops.ts`, run by its REST handler and by its `food.*` procedure; what it
  takes (Zod) and answers is the contract in `api/trpc/food/` (`schemas.ts`, `ops.ts`), and nutrition
  does not compile when the two differ.
- **English only** (#215). A string is written where it is used, in `t('…')` (`tn()` for a count), and shown as
  it stands; there is no pack to add it to. Dates and numbers are en-GB (`dateLocale()` in `lib/i18n.ts`).
  A profile from before may still hold `lang`, `langAuto`, `enParens` or `enOnly`: nothing reads them.
- **Dependencies stay few.** The frontend is React, Router, Zustand, tRPC, TanStack Query and Zod Mini plus Capacitor plugins; the
  API has web-push, `@trpc/server` and Zod. A new dependency needs a good reason; raise it before adding one.
- **TypeScript step by step.** New files are `.ts`/`.tsx` (strict); imports carry the real extension
  (`./x.ts`) and shared files use erasable syntax only. Data types live in `frontend/src/types/model.ts`.
- User-facing text is plain and human, with no em dashes. Don't commit `data/`.
