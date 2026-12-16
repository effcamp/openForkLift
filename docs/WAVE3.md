# Wave 3: one app

_Started 2026-12-14. Tracks [#57](https://github.com/effcamp/openForkLift/issues/57) (Planned: Wave 3).
Builds on [WAVE2_DESIGN.md](WAVE2_DESIGN.md), whose "Where Wave 3 ends up" is the target._

0.1.0 ships only the merged app: one Postgres, one API at one origin with one login, the gym app as
the shell with the food screens in it, and the JSON files gone through a one-time import. Wave 3
gets there in four steps, each a series of small PRs that each leave `main` working:

1. **One Postgres.** The shared database package, the `core` and `gym` schemas, the one-time
   import of the gym's JSON files, and per-record sync on top (WAVE2_DESIGN.md, piece 3).
2. **One API at one origin** with the one login: nutrition's handlers join the gym's, its tables
   move into a `nutrition` schema of the same database, and the login moves into `core`. The
   gym's JSON files go too: the server's readers of the document (reminders, the nudge check, API
   tokens, MCP) read records, and the document sync (`/api/data`) is removed from the app and the
   API.
3. **The gym app as the shell.** The food screens are ported area by area; Next.js and
   nutrition's WebView shell are retired.
4. **Two or three images**, with the nginx web image as the gateway. _Three since the images PR:
   `gym-api` (with nutrition's handlers, catalogue seed and import jobs), `gym-web` (the gateway)
   and the optional `gym-mcp`; the `nutrition-tools` image went._

## Step 2, in order

1. **`nutrition` schema.** Nutrition's Drizzle tables move from `public` into `nutrition` (a
   roll-forward migration, `ALTER TABLE ... SET SCHEMA`), and nutrition runs on the shared
   database. A deployment's existing nutrition data is moved once from its own Postgres.
   _Migration 0024 moves them (any already in `nutrition` stay); every connection sets
   `search_path` to `nutrition, public`, so SQL written by hand needs no schema name and pg_trgm
   stays in `public`. Running nutrition on the gym's database comes with the one stack (step 4)._
2. **One set of body data.** Nutrition's `body_weights`, `body_measurements` and `day_notes` fold
   into the gym's records (`gym.weigh_ins`, `gym.measurements`, `core.day_notes`), one of each.
   _The app writes them as records only. Nutrition's check-in, history and day view read the
   weigh-ins (in kg, from the profile's unit) and the day note from the records
   (`src/packages/db` `body.ts`, plugged in through nutrition's `useBodySource`); the one API no
   longer serves nutrition's own body-weight, measurement and day-note routes. On start the gym
   API moves what nutrition kept of its own into the records once (`foldNutritionBody`): its
   manual weigh-ins (not the copies of the gym's), its measurements (one arm and one thigh become
   the right side) and its notes, each only on a day the records do not have, then drops them._
3. **The login in `core`.** The owner, password and sessions (`db.json`, `api/sessions.js`) move
   into `core` tables; nutrition's own users, sessions, passkeys and pairing go.
   _The gym API keeps its state in `core.users`, `core.sessions` and `core.server_state` (push
   subscriptions, API tokens, OAuth clients, one row per collection) and now needs `DATABASE_URL`.
   On its first start with the database it moves `db.json` in and keeps the file aside as
   `db.json.imported`. Nutrition's own login goes with its handlers (4)._
4. **One API.** Nutrition's route handlers (framework-free services in `src/modules`) are served
   by the one API under `/api/nutrition/v1/*`, at the gym's origin, with the one login. (Since #218
   only the food export is a route there; the rest are the `food.*` tRPC procedures.)
   _`src/packages/food/build.mjs` bundles the route files the merged app keeps (54 of 86:
   not nutrition's sign-in, accounts, admin, pairing with openGym or Web Push) into one
   `dist/api.mjs` with a copy of the migrations; the gym API loads it (`nutrition.ts`,
   `/opt/forklift-nutrition` in the image), migrates nutrition's tables on the same database and
   serves the handlers to the signed-in owner only. A handler sees the owner as nutrition's one
   local user (`src/server/host.ts`) and never reads a cookie or token itself; nutrition's own
   cookies are dropped. The Next.js app keeps running the same files until step 3 retires it._
5. **JSON gone.** The server's readers of the document read records; the document sync and
   `/api/data` go.
   _App side: the app syncs only through `/api/gym/sync` and reads the server's profile from its
   records (sign-in, backup import, reset). A sign-in to the account the copy already belongs to
   syncs record by record without asking; a converting unit switch pulled from another device
   converts this copy first, so what it logged in the old unit goes up converted. `sync-merge.js`
   keeps its stamping helpers, which the app still uses._
   _Server side: the API's readers (the reminder tick, the nudge check, the push language, the
   media store) read the owner's profile put back together from the records, kept in memory and
   brought up to date after every write of records (`records.js` `cachedProfile`). The API token
   routes read the records and write a token's change as records (`writeDiff`); their `rev` is
   the records' cursor. `/api/data`, `/api/data/rev`, the per-user `state-<uid>.json` files and the
   mirror between document and records are gone; the owner's file from before records is imported
   once on start and kept aside as `state-<uid>.json.imported`. The MCP server reads and writes
   only through the token routes (its data-folder mode and paired-session tokens went).
   `api/sync-stamps.js` is out of the server and its image, kept only while frontend tests still
   compare `lib/sync-merge.ts` against it._

## Step 3, in order

The food screens move into the gym app (`src/apps/client`) area by area, each talking to
nutrition's handlers in the one API (`/api/nutrition/v1/*`, the gym's own login). Each area is a
PR or a few, ported from nutrition's Next.js pages and components (`src/packages/food/app/(app)`,
`src/components`) as React, Router and Zustand in strict TypeScript, with its pure rules in
`src/lib` beside a test. Food state stays out of the profile store: `store/useFood.ts` and
`lib/food-api.ts` (since replaced by tRPC and TanStack Query: PLAN.md decision 12). Body weight, measurements and the day note are the gym's records already
(step 2.2): the food screens show the gym's day note and never port nutrition's own. Section
numbers are FEATURES.md's.

1. **The diary day, search and add.** A Food tab: a day with its meals and entries, the day's
   energy, protein, carbs and fat against its targets (a total some foods did not know reads
   "≥"), stepping between days; search the catalogue or pick a recent food (at its last portion),
   choose an amount in the food's own portions, its package, grams or millilitres, and log it into
   a meal; tap an entry to change its amount, unit or meal, or delete it with Undo. §8: diary by
   day and meal, entry snapshots and honest totals, food search, recent. Online only; metric units.
   _Ported in #84: `views/Food.tsx`, `views/FoodAdd.tsx`, `components/FoodAmountSheet.tsx`,
   `lib/food-amount.ts` (the amount maths, ported from nutrition's `calc.ts` and `units.ts`),
   `lib/food-day.ts`, `lib/food-api.ts`._
2. **Faster logging.** Frequent foods, favourites, recent searches, eat again, repeat yesterday,
   copy a meal, duplicate an entry, "usually with", quick entry from macros, own portions, saved
   meals, describe your meal, most protein per kcal, external search. §8.
   _Ported in #89 (the add screen): recent by date or how often, eat again, favourites, recent
   searches, most protein per kcal, external search, quick entry, describe your meal, own portions,
   duplicate an entry (`views/FoodAdd.tsx`, `components/QuickEntrySheet.tsx`,
   `components/DescribeSheet.tsx`, `lib/food-shortcuts.ts`)._
   _Ported in #94 (the day): repeat yesterday, the same meal as the day before, copy a meal from
   the day before or to the next days, save a meal and Saved meals on the add screen, "usually
   with" (`views/Food.tsx`, `lib/food-copy.ts`). Left for later areas: a recipe from a meal
   (area 4) and meal plans (area 7)._
3. **Barcode and missing products.** The app's own scanner (CodeScannerPlugin, `CameraScan.jsx`)
   to `/barcode/:code`, Nutri-Score and NOVA, adding a product from its label (no moderation
   queue). §9.
   _Ported in #95: `views/FoodBarcode.tsx` (`/food/barcode/:code`, typed on the web, the barcode
   button on the add screen scans in the app), `components/FoodProductCard.tsx` (the product with
   its Nutri-Score and NOVA, and Log), `lib/food-barcode.ts` (nutrition's GTIN rules),
   `lib/food-scan.ts` (`scanCode` with food formats; UPC-E added to CodeScannerPlugin). A missing
   product is added with area 4's `views/OwnFood.tsx`, which now takes a barcode and goes back to
   the barcode's screen to log it._
4. **Foods and recipes.** Your foods, categories and duplicates; recipes with servings and import
   from a URL or a pasted list. §9.
   _Your foods, categories and duplicates ported in #88: `views/FoodLibrary.tsx`, since #308 part of `components/FoodList.tsx` (your foods and
   the catalogue's groups, reached from the add screen; tap logs, the pencil edits),
   `views/OwnFood.tsx` (a food from its label, per 100 or per serving; delete; "looks like the same
   food", which hides yours as a copy), `lib/own-food.ts`, `lib/food-categories.ts`,
   `lib/food-library-api.ts`, `components/FoodLog.ts`._
   _Recipes ported in #93: the Recipes list on the same screen (tap logs a portion, the pencil
   edits), `views/RecipeEdit.tsx` (ingredients with their own units, portions, cooked weight, the
   numbers per portion as you type; a new recipe can start from a recipe page's link or a pasted
   list, with the lines no food was found for left to place), `components/FoodPickerSheet.tsx`,
   `lib/recipe.ts` (nutrition's computeRecipe, ported). Making a recipe from a logged meal is not
   ported: it belongs with area 2's saved meals._
5. **Drinks, water and supplements.** The water goal and quick drinks, the supplement stack,
   "Taken", label lookups (DSLD). §8, §12.
   _Ported in #97: the water card on the diary day (progress toward the water target of the
   targets screen, 250 and 500 ml in one tap, any other drink from a sheet of presets with their
   typical values, logged as estimates into the day's Drinks), `components/FoodWater.tsx`,
   `lib/drinks.ts`; the day's doses on the diary day with Take and "take all" for a time
   (`components/FoodSupplements.tsx`); `views/Supplements.tsx` (due today, the stack with times,
   weekdays, servings per dose, counting toward the totals, favourite; what was taken in the last
   two weeks; finding a product in the catalogue or the NIH label database and importing its label),
   `views/SupplementEdit.tsx` (a product of your own from its label, a compound weight turned into
   the element only for an exact chemical form), `lib/supplements.ts`, `lib/supplement-api.ts`,
   `store/useSupplements.ts`. Not ported: water and dose reminders (notifications), drinks to
   Health Connect (§14), and a supplement's barcode lookup, which waits for area 3's scanner._
6. **Targets and the weekly check-in.** Targets and presets, protein and fat per kg, the check-in
   with adaptive expenditure, pace and the soft landing, training-day targets and "strength on
   this diet" read straight from the gym's records, your own week. Nutrition's setup survey
   becomes a first targets screen. §10, §11.
   _Ported in #87: `views/FoodTargets.tsx`, `views/FoodSetup.tsx`, `views/FoodCheckIn.tsx`,
   `lib/food-targets.ts` (survey maths, presets, per-kg macros, your own week, pace steps),
   `lib/food-body.ts`. Training and the goal weight, sex, birth year and height come from the
   gym's records through nutrition's `useTrainingSource` and the body source's `profile`
   (`src/packages/db/training.ts`); training-day source `'gym'`._
7. **What the numbers say.** What fits now, vitamins and minerals, good sources, own references,
   how your numbers are calculated, this week so far, plan ahead and the shopping list. §8, §10.
   History charts wait for in-app charts (Phase 7).
   _Ported in #98: vitamins and minerals (`views/FoodNutrients.tsx`, from a row under the day),
   your own references in it, good sources (`views/FoodSources.tsx`, tap logs today), and how your
   numbers are calculated (`views/FoodHow.tsx`, from Targets, the check-in and the report);
   `lib/food-numbers.ts`, `lib/food-how.ts`, `lib/food-numbers-api.ts`. Nutrition's report and
   sources now take sex and birth year from the gym's profile (`referenceBody`)._
   _Ported in #107: what fits now and this week so far on today, days planned up to a week ahead
   with the shopping list (`views/FoodShopping.tsx`), and the meal plan that area 2 left here
   (`views/FoodMealPlan.tsx`, planned rows in each meal, "Plan this meal on" in a meal's ⋯);
   `components/FoodPlan.tsx`, `lib/food-fits.ts`, `lib/food-plan.ts`._
8. **Food on Home.** Today's food on the gym's Home from the diary, protein meals per day and
   training times; the sister-app link (`lib/sister-nutrition.js`, `SisterApps.jsx`, the gym
   API's nutrition source) goes. §11.
   _Ported in #108: `components/FoodHome.tsx` (Food today on Home: energy and macros against the
   day's targets, water, protein meals; a tap opens the Food tab; a Customize card),
   `components/FoodTraining.tsx` (on the diary day, the session done with its rough cost or the one
   planned with the usual start and a carbs hint, and the protein meals), `lib/food-training.ts`
   (nutrition's `proteinFeedings`, `sessionKcal` and `usualStartMinutes`, ported). Training and the
   body weight are read from the gym's profile on the device, which is the server's records, so no
   route was needed. The link went: `lib/sister-nutrition.js`, `SisterApps.jsx`, the Integrations
   card and the report's nutrition section; the gym API's nutrition source had already gone in #36.
   Nutrition's own `integration/*` routes go with the Next.js app (area 9)._
   _Since then, which meals count as protein meals is a choice per meal (Settings, Food): the goal is
   how many of them count, at most four, and another meal with enough protein fills a dot without
   raising it. The choice is `proteinMeal` on the meal in nutrition's settings, stored only once
   made: until then every meal but a snack counts (`isProteinMeal` in `core/food-prefs.ts`), and the
   server keeps it when an app saves the meals without it._
9. **Settings, then Next.js goes.** Meal names, the day's start hour, kcal or kJ, imperial units,
   the food export. Then the Next.js pages, nutrition's WebView shell (`apps/nutrition/mobile`)
   and its own login go; `apps/nutrition` keeps its modules and the handlers the one API serves.
   _Settings ported in #109: Settings → Food (`views/FoodSettings.tsx`): the day's meals (rename,
   add, remove, reorder), kcal or kJ, metric or imperial food amounts (height in feet and inches),
   the hour a food day starts, and the export (JSON; the diary and supplements taken as CSV). The
   settings stay on nutrition's user; `lib/food-prefs.ts` has the rules and `useFoodPrefs()` the
   settings in use, and every food screen and Home's food card follow them. The formulas on "How
   your numbers are calculated" stay in kcal. Nutrition's export no longer has the gym's weigh-ins,
   measurements and notes._
   _Next.js retired in #110: the pages, components, proxy, service worker, i18n packs, the WebView
   shell (`mobile/`, `local/`), sign-in, register, passkeys, invites, tokens, admin, push, the openGym
   pairing and integration routes, and the body routes all went. `apps/nutrition` keeps
   `src/app/api/v1` (48 handlers, all served now), `src/modules`, `src/db`, the seed and import
   scripts; the `nutrition` image, `dev:nutrition` and `compose:nutrition` went._

**Cut on the way** (FEATURES.md): nutrition's welcome survey, What's new, the getting-started card
and update card, its admin, about, privacy and offline pages, sign-in and register, its service
worker, the fasting timer, calendar rings, the Today layout, patterns, autoplan and AI photos.

**Logging without a connection** (the outbox PR): the diary keeps the last 14 days read on the
device, and logging, changing or deleting an entry without a connection waits in an outbox
(`lib/food-outbox.ts`, in localStorage). A waiting food shows in its meal as "Waiting to send",
without numbers (the server works those out), and is sent in order once the server answers: on
going online, on coming back to the app, and every half minute. Each add keeps its
Idempotency-Key, so a send whose answer was lost logs once. What the server refuses is dropped
and named on the Food tab. Copies, saved meals, drinks and supplements still need a connection.

## The database package (`src/packages/db`)

TypeScript, run by Node as it is (type stripping, erasable syntax only), with Drizzle ORM and
postgres.js. Migrations come from `pnpm --filter @forklift/db db:generate` (drizzle-kit) and only
roll forward: a bad one is fixed by the next. Their journal is `drizzle.forklift_migrations`,
beside nutrition's own `drizzle.__drizzle_migrations` while both still run against one database.

- **`core`**: what belongs to no single domain. Now the day note and `core.change_seq`, the
  sequence every synced write takes its place from; in step 2 the owner and the sessions.
- **`gym`**: the training profile, one table per kind of record.
- **`nutrition`**: step 2. Until then nutrition keeps its tables where they are.

One owner per server, so no table has a user column.

### The gym profile as records

The app keeps one profile document. The server keeps it as records (`src/records.ts`, no
dependencies, so the app's outbox uses the same file):

| Kind | From the document | Id | Table |
|---|---|---|---|
| workout | `workouts[]` | its `id` | `gym.workouts` (+ `date`, `exercise_ids`) |
| routine | `routines[]` | its `id` | `gym.routines` |
| exercise | `customEx[]` | its `id` | `gym.exercises` |
| weigh_in | `bodyweight[]` | `<day>` or `<day>\|<t>` | `gym.weigh_ins` (+ `date`, `weight`) |
| measurement | `measurements[]` | `<day>` or `<day>\|<t>` | `gym.measurements` (+ `date`) |
| gym_card | `gymCards[]` | its `id` | `gym.gym_cards` |
| equipment_profile | `equipProfiles[]` | its `id` | `gym.equipment_profiles` |
| programme | `programmes{}` | the key | `gym.programmes` |
| day_form | `dayForm{}` | the date | `gym.day_forms` (+ `date`) |
| day_note | `dayNotes{}` | the date | `core.day_notes` (+ `date`, `tag`) |
| map_entry | each key of `exWeights`, `plates`, `loadKind` and the other keyed maps | `<map>:<key>` | `gym.map_entries` (+ `map`, `key`) |
| setting | every other top-level key | the key | `gym.settings` |

The running workout (`active`) stays on the device until it is finished, and `_rev` belongs to
the old document sync. Every table has the same bookkeeping: `version` (the record's own write
count, which a device sends back as the version it last saw), `seq` (from `core.change_seq`, so a
device asks for everything past the `seq` it has), `ord` (the item's place in its list),
`updated_at`, `deleted_at` (a tombstone, kept so the deletion reaches every device) and `data`
(the record as the app knows it), and `edited_at` (when the device made the last edit, ms; empty for
a record from the import). The lifted columns are rewritten from `data` on every write.

### The one-time import

`importProfile(db, S)` writes a profile document as records, in one transaction, and only into
an empty profile, so running it twice is harmless. The gym API runs it on start-up from the
owner's `state-<uid>.json`, without the server's bookkeeping (`_rev`, `_wid`, ...) and document
sync's (`deleted`, `edited`, `undone`, `resetAt`, `resetIds`), and then keeps the file aside as
`state-<uid>.json.imported` (whether or not the profile was empty). A file that cannot be read
stays where it is and is tried again on the next start.

### Per-record sync (`src/packages/db/sync.ts`)

A device sends **changes**: `{ opId, kind, id, baseVersion, at, ord?, data?, deleted? }`, each made
on the version of the record it last saw (0 for a new one) at time `at`. Each change is its own
transaction:

- **On the current version** (or a record the server does not have): written. The record takes
  the next `version` and a new `seq`.
- **On an older version**: the later edit wins. A change made after the record's last edit
  (`at >= edited_at`, the incoming one on a tie) is written; an older one comes back `kept` with the
  record as the server has it, and the device takes that. A record from the import has no edit
  time and loses to any edit. This is whole-record last-writer-wins; merging field by field, as
  document sync does with `_f`, can come later if it is missed.
- **Whose clock**: `at` is on the server's clock. Every sync answer carries the server's `now`; the
  device keeps the offset to its own clock (`lib/record-sync.ts` `clockOffset`, kept across restarts)
  and stamps its edits with the corrected time, and the server takes an `at` in its future as its
  own now. A phone whose clock is wrong cannot win or lose a conflict by it, and edits made offline
  keep the order they were made in (#92).
- **A default is not a choice**: a setting an update added starts at its default on each device
  (the store's `DEF`). Until the server has answered about it, the device sends it with `at` 0, so it
  fills the record in when there is none and loses to whatever another device chose; a pulled value is
  taken over it. Before this, updating a phone switched back on what had been switched off elsewhere.
- **A deletion** leaves a tombstone. Deleting what is already deleted, or was never there, is a
  no-op.
- **A retry** (the same `opId`, kept in `core.sync_ops`) gets its first answer and writes nothing,
  so a device that lost the response can send its outbox again.
- **Not a change** (unknown kind, no id, a `map_entry` id without `<map>:`) comes back `invalid`,
  and the rest of the batch goes ahead.

A device **pulls** with `changesSince(since)`: every record with `seq > since`, tombstones
included, oldest first, in pages (`more`), and the `cursor` to ask from next time.

### The gym API on Postgres

`DATABASE_URL` (a `postgres://` URL) is required (`src/services/api/records.js`). On start the API
migrates the database and imports the owner's document once, retrying every 5 s until the
database answers. Devices use:

- `sync.pull` `{ since, limit }` the records written after a cursor;
- `sync.push` `{ changes }` one result per change and the newest cursor.

Both are tRPC procedures (the REST pair they began as, `/api/gym/sync`, went in #218). They are the
owner's alone, and answer 503 until the import has run and the profile was read.

The server's own readers (the reminder tick, the nudge check, the language of a push, the media
store's bookkeeping) read the owner's profile from memory: put back together from the records at
start, then brought up to date with the records written since its cursor after every write of
records, before the write is answered, and read whole again every ten minutes. Only this server
writes the records. A scoped API token reads the profile from the records (`tokenData.get`, its
`rev` the cursor) and its write goes in as records: only what differs from the profile it read
(`writeDiff`); a list item that moved or is new takes a place between its neighbours.

src/packages/db is TypeScript that Node runs as it is, which Node does only outside `node_modules`, so
the API imports it by name (`@forklift/db`), a workspace link to its folder in the repo and in the
image alike.

The gym's compose stack (`apps/gym/docker-compose.yml`) runs its own `postgres:19-alpine` (`db`,
volume `pgdata`, not published) and points the api at it, so a deployment syncs records. It needs
`POSTGRES_PASSWORD` in its `.env` (`pnpm compose:gym` sets a dev one). On the first start the api
imports the owner's JSON file from `./data` (kept aside as `.imported`); back up the `pgdata` volume as
well as `./data` from then on.

### The app's side (`src/apps/client/lib/record-sync.ts`)

With `records` in the config, the store (`useStore.ts`) syncs records instead of the document. It
keeps, per account and server (`gym_records` in localStorage), what it last agreed with the server
about each record (version, a hash of its data, its place), the cursor of the last pull, and a
batch sent without an answer yet, which goes again as it is so the server answers it once.

- **Push**: the records this copy holds differently from what the server confirmed, as changes
  on the versions last seen, timed by the last edit; 500 at a time. A change that lost comes back
  with the server's record, which the copy takes.
- **Pull**: on every check (the half-minute poll, focus, coming back online) the records written
  since the cursor. A record changed here and not yet sent stays as it is here; its change goes
  out and the server decides.
- **The first pull** for an account on a device takes the server's records over this copy's, and
  what only this device has goes up after. A change still owed to the document sync is pushed the
  old way first, so the switch loses nothing.

List order travels as each item's place (a number, `ord`), so an item can go between two others
without moving them (`placeList`).
