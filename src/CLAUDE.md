# src

All the code: the app (`apps/client` in its Android shell `apps/android`), the services (`services/api`,
`services/mcp`) and what they share (`packages/`). `docs/ARCHITECTURE.md` maps it, and the root CLAUDE.md
says where a change goes. Paths below that start with `lib/`, `store/`, `views/` or `types/` are in
`src/apps/client`; those that start with `trpc/` are in `src/services/api`. The old name `opengym` stays
where a phone or server has it saved (file names, storage keys, the widget's class): renaming it would lose data.

## Commands

pnpm only, from the repo root workspace (`pnpm install` at the root once). Run services with the
root `pnpm dev:gym*` / `pnpm compose:gym` scripts so the env files and your worktree's ports load
(root docs/ENV.md).

```sh
# the app (src/apps/client): only the tests around your change, CI runs the rest
pnpm test:changed                     # or test:related <files>, test:watch
pnpm exec vitest run lib/x.test.js -t "name"
pnpm test                             # the app's whole suite: CI's job, not for the shared dev machine
pnpm test:tz [files]                  # the same in UTC, America/Halifax and Australia/Lord_Howe
pnpm typecheck                        # tsc over the .ts/.tsx files
pnpm build:mobile                     # then gradle: root docs/DEV_ENVIRONMENT.md

# the rest, each from its own folder; name the files that cover your change
cd src/packages/core && pnpm test:changed               # the training rules
cd src/services/api && pnpm test:file test/x.test.js    # node --test, needs Docker
cd src/services/mcp && pnpm exec vitest run test/x.test.js
cd src/packages/food && pnpm exec vitest run test/x.test.ts

# from the repo root
node scripts/catalogue/build.mjs --check       # when you touch the catalogue (CI runs it too)
node src/apps/client/scripts/source-strings.mjs # every string the app shows; --files says where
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
  `packages/core`, with its test in `packages/core/test/`. Core imports nothing but itself: no
  browser, no Node, no React.
- **Code that exists twice.** Change both sides together: the workout card's buttons in
  `apps/android/.../WorkoutCard.java` and `lib/live-glance.ts`. A rule the app and the server share
  lives in `packages/core`, which both import (`services/api/reminders.ts` runs the reminders' on the
  server); never copy one into a service.
- **Generated files.** `packages/exercise-catalogue`'s `data.js`, `texts/` and `version.json` come from
  `catalogue/` via `scripts/catalogue/build.mjs`; edit the catalogue, never the output. The app has that
  copy built in and downloads a newer one from the API (#252, the package's README); core reads the
  active one once, when it loads (`activeCatalogue()`).
- **API calls are tRPC procedures** (`trpc/router.ts`, Zod inputs in `trpc/schemas.ts` with a
  `.describe()` on every field). Each calls an operation in server.ts's `ops`, which refuses with an
  `HttpError` (`http-error.ts`). A REST route is only for what sets a cookie, carries a file or is
  called from outside the app (OAuth, the Docker health check, `NudgeCheckJob.java`): those are in
  the `routes` object of `server.ts`, keyed `'METHOD /path'`, and in `openapi.yaml`
  (`openapi-routes.test.js` compares them). Tests call procedures with `rpcQuery` and `rpcMutate`
  (`services/api/test/helpers.mjs`).
- **The app's calls to the API.** Screens ask through TanStack Query: `useQuery(trpc.tokens.list.queryOptions())`
  from `lib/query.ts` (defaults, the account's cache, what is asked again); code outside
  React calls `trpcClient` (`lib/trpc.ts`). Both send over `lib/api.ts`, so errors have `status` and
  `code` as `api()`'s do. `{ context: { alone: true } }` keeps a call out of a batch.
  The routes that are REST (sign-in, OAuth, media, the food export) are called with `api()`, inside a
  query's `queryFn` on a screen. Query keys starting with `'gym'` mirror the on-device training log. Types come from the
  API's source, so `src/services/api` must be there to type-check the app, not to build it.
  In food, a write then says what it changed (`diaryChanged`, `libraryChanged`, ... in
  `lib/food-queries.ts`), and diary writes go through `diary.*` in `store/useFood.ts`, which keeps
  them when there is no connection. A new button that saves uses `useSave` (`lib/use-save.ts`),
  `useMutation` that takes one tap at a time, with no busy state beside it. Tests answer calls with
  `test/utils/trpc.ts` or `food-server.ts`.
- **Sync.** The server keeps the profile as records in Postgres (docs/ARCHITECTURE.md, `packages/db`);
  a device syncs with one call, `sync.exchange`: its edits go in, and what was written since its cursor comes back
  (docs/design/SYNC.md, `store/profile/exchange.ts`). The app's calls are in `lib/sync-transport.ts`, with `sync.switchUnit` for kg
  and lb, which only the server switches. `sync.push` and `sync.pull` stay for older apps until step 9 of #502.
  An edit waits in `pending` from the moment it is made, and `update()` puts it there: change the profile through it
  (screens: `editGymRecords()`), never by setting `S`. A backup and a reset are such edits too (`store/profile/backups.ts`); only a sign-in puts a copy in place with what is known of it (`standOn` in `store/profile/records.ts`). A record that is missing is no deletion. In tests every save is checked, and one with a
  change that is noted nowhere fails (`store/profile/save-check.ts`). A new
  list, map or setting of the profile is a line in `packages/core/synced.ts` and its type in `model.ts`, and nothing else
  (docs/design/SYNC.md, "Adding something"). The server's readers (reminders, the nudge check, media) read the
  profile from the records (`services/api/records.ts` `cachedProfile`); the API tokens and the MCP
  server read and write records too.
- **One save** (docs/design/SYNC.md, "One save"). All that has to survive a restart, and that the sync
  goes by, is in one save, written whole on every change: a file on the phone, one localStorage key in a browser. A new part
  goes in `Save` (`store/profile/types.ts`) and `shapes.ts`, never in a key or a file of its own. A test puts one there and
  reads it with `test/utils/saved.ts`.
- **Gym records in screens.** Workouts, routines, weigh-ins and measurements are read with the hooks
  of `store/gym-records.ts` (`useWorkouts()`, ...) and edited with its
  `editGymRecords()`. They are TanStack Query queries over the store, which stays the truth, offline
  included: no fetching, invalidating or retrying them, and no Query mutation around an edit. A
  helper that takes the whole profile still gets `S`, and so does the workout being logged
  (`S.active`).
- **Data from outside the running app is checked** (`lib/saved-data.ts`, Zod Mini): the
  save, a kept copy, a backup and the records the sync brings. What fits passes
  as the same object; a broken record is mended or left out, its original kept for Settings, Data &
  backup (`lib/set-aside.ts`), and never sent as a deletion. A
  list or map whose shape needs more than an id gets it there; a small JSON key of its own in localStorage is read
  with `lib/stored.ts`. Import `zod/mini`, never `zod` or an API schema, in the app: all of Zod is 98 KB gzipped.
- **Sign-in.** One owner and one password (docs/ARCHITECTURE.md): a browser gets a session
  cookie, the phone app a device token (`/api/login/device`). Better Auth keeps the password hash
  and the sessions (`services/api/auth.ts`, tables `core.auth_*`, issue #240), storing only each
  token's SHA-256; the routes, the throttle and the audit log stay in `server.ts`, and Better Auth's
  own HTTP endpoints are not served. Each request's session is looked up once (`resolveSession`).
  There are no passkeys, pairing codes or device links any more.
- **Postgres.** The API needs `DATABASE_URL` (`pnpm dev:gym` starts one; `pnpm dev:db` alone). Its
  tests start one per run (`packages/test-postgres/shared.ts`) with a database per server started,
  so Docker must be running; `readServerDb(dataDir)` in `services/api/test/helpers.mjs` reads what a server saved.
- **Food in the API.** It runs from a bundle of `packages/food` (`services/api/nutrition.ts`, built by
  `packages/food/build.mjs`; `pnpm test` and `pnpm dev:gym-api` build it). What the app calls is one operation each in `packages/food/ops.ts`, run by its `food.*`
  procedure; what it takes (Zod) and answers is the contract in `packages/contract/food/` (`schemas.ts`,
  `ops.ts`), and nutrition does not compile when the two differ. The food export is the one route
  (`GET /api/nutrition/v1/me/export`), because it is a file.
- **English only** (#215). A string is written where it is used, in `t('…')` (`tn()` for a count), and shown as
  it stands; there is no pack to add it to. Dates and numbers are en-GB (`dateLocale()` in `packages/core/i18n.ts`);
  a time of day is AM/PM on every screen and notification: `fmtClock` (an instant) and `fmtClockTime` (a stored `HH:MM`) in `packages/core/format.ts` (#492).
  A profile from before may still hold `lang`, `langAuto`, `enParens` or `enOnly`: nothing reads them.
- **Settings** (root docs/ENV.md). Only a service's `config.ts` reads `process.env`, once, at the start; the
  rest gets values handed to it. A new one needs a line there and one in `deploy/.env.example`.
- **Dependencies stay few.** The app is React, Router, Zustand, tRPC, TanStack Query and Zod Mini plus Capacitor plugins; the
  API has web-push, `@trpc/server` and Zod. A new dependency needs a good reason; raise it before adding one.
- **TypeScript** (strict). Imports inside a package carry the real extension (`./x.ts`); another package
  is imported by name (`@forklift/core/history`) and has to be in the importer's `package.json`. Erasable
  syntax only, since Node runs the API, the MCP server and the packages as they are. The profile's types
  are in `packages/core/model.ts`.
- User-facing text is plain and human, with no em dashes. Don't commit a `data/` folder.
