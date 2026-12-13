# Proposed database changes (Drizzle / PostgreSQL)

Ordered by the roadmap phase that needs them. Each is additive (new tables or nullable columns), so
`AUTO_MIGRATE` stays safe and older app versions keep working against a newer schema for a release.
File: `src/db/schema.ts`, new migrations `drizzle/0007_...` onward via `npm run db:generate`.

## 1. Sync-ready diary rows (needed for Health writes, incremental sync, native app)

```ts
// diary_entries, supplement_intakes, body_weights: add
updatedAt: updatedAt(),                       // body_weights and intakes lack it today
deletedAt: ts('deleted_at'),                  // tombstone instead of DELETE
rev: bigint('rev', { mode: 'number' }).notNull().default(sql`nextval('sync_rev')`),
```

```sql
CREATE SEQUENCE sync_rev;
CREATE INDEX diary_user_rev_idx ON diary_entries (user_id, rev);
```

**Why:** today a deleted entry is just gone, so a second device or a Health writer cannot learn about the
delete. A global monotonic `rev` gives `GET /api/v1/changes?since=<rev>` for free and matches openGym's
`_rev` idea without its whole-document conflicts. Deletes become `deleted_at` + a nightly purge after 30 days.
Reads add `WHERE deleted_at IS NULL` (one helper in each service).

## 2. Targets per weekday and per training day

```ts
export const nutritionTargets = pgTable('nutrition_targets', {
  // existing columns ...
  /** null = every day; 0..6 = only that weekday (0 = Sunday) */
  weekday: integer('weekday'),
  /** null = any day; 'training' | 'rest' = only on days openGym plans as such */
  dayKind: text('day_kind', { enum: ['training', 'rest'] }),
}, (t) => [uniqueIndex('targets_user_date_uq').on(t.userId, t.effectiveFrom, t.weekday, t.dayKind)])
```

Resolution order for a date: newest `effectiveFrom ≤ date`, then the most specific match
(dayKind + weekday > dayKind > weekday > plain). `src/lib/targets.ts` gets one `resolveTargets(rows, date,
dayKind)` with unit tests. **Why not a jsonb "variants" blob:** history must keep the target that applied that
day, and a row per variant keeps the existing "valid from" versioning working unchanged.

## 3. Expenditure estimates and check-ins (adaptive TDEE)

```ts
export const expenditureEstimates = pgTable('expenditure_estimates', {
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  date: date('date', { mode: 'string' }).notNull(),
  kcal: real('kcal').notNull(),             // estimated maintenance for that day
  trendWeightKg: real('trend_weight_kg'),
  intakeAvgKcal: real('intake_avg_kcal'),   // complete days only
  loggedDays: integer('logged_days').notNull(),
  weighIns: integer('weigh_ins').notNull(),
  method: text('method').notNull(),          // 'prior' | 'adaptive-v1'
  createdAt: createdAt(),
}, (t) => [primaryKey({ columns: [t.userId, t.date] })])

export const checkIns = pgTable('check_ins', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  weekOf: date('week_of', { mode: 'string' }).notNull(),
  previousTargets: jsonb('previous_targets').$type<MacroTargets>().notNull(),
  proposedTargets: jsonb('proposed_targets').$type<MacroTargets>().notNull(),
  explanation: jsonb('explanation').notNull(),   // inputs shown in "why this changed"
  status: text('status', { enum: ['proposed', 'accepted', 'edited', 'skipped'] }).notNull(),
  decidedAt: ts('decided_at'),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('check_ins_user_week_uq').on(t.userId, t.weekOf)])
```

**Why:** estimates are derived data, but keeping them makes the chart instant and the explanation
reproducible (the algorithm will change; old check-ins must still say what they said). Accepting a check-in
inserts a normal `nutrition_targets` row, so the rest of the app does not change.

## 4. Recipes inside recipes, and cooked weight per portion

```ts
// recipe_ingredients: add
subRecipeId: uuid('sub_recipe_id').references(() => recipes.id, { onDelete: 'set null' }),
// check: exactly one of food_id / sub_recipe_id / snapshot-only
// recipes: add
sourceUrl: text('source_url'),       // URL import (schema.org Recipe)
mealieId: text('mealie_id'),         // optional Mealie connector
archived: boolean('archived').notNull().default(false),
```

Cycle check in `modules/recipes/service.ts` (depth limit 3, refuse A→B→A). Snapshots already make this safe
for history. **Why:** batch cooking (a sauce used in three meals) is the lifter's normal week.

## 5. Per-user foods and servings

```ts
export const userServings = pgTable('user_servings', {
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  foodId: uuid('food_id').notNull().references(() => foods.id, { onDelete: 'cascade' }),
  label: text('label').notNull(),          // "my bowl", "1 scoop"
  grams: real('grams').notNull(),
  lastUsedAt: ts('last_used_at'),
}, (t) => [primaryKey({ columns: [t.userId, t.foodId, t.label] })])

// favourite_foods: add  lastAmount real, lastUnit text  (moves "remember last portion" out of the
// recent-entries query and makes it explicit)
```

**Why:** "my shaker scoop is 32 g, not the label's 30 g" is the most common edit, and it should not change
the shared catalogue record.

## 6. Search quality

```ts
// foods: add
commonName: text('common_name'),         // "Chicken breast, raw" instead of USDA's long form
popularity: integer('popularity').notNull().default(0),   // instance-wide log count, nightly
synonyms: jsonb('synonyms').$type<string[]>().notNull().default([]),  // incl. DE names
```

Ranking: `similarity(search_text) * 0.6 + user_history_boost * 0.25 + log(popularity+1) * 0.1 + short_name
bonus * 0.05`. **Why:** fixes B4 (overripe bananas first) without a search engine. `commonName` can be filled
by a curated CSV for the top 500 foods (like openGym's exercise alias table).

## 7. App links (openGym and others)

```ts
export const appLinks = pgTable('app_links', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  app: text('app', { enum: ['opengym'] }).notNull(),
  baseUrl: text('base_url').notNull(),
  tokenEnc: text('token_enc').notNull(),   // AES-GCM with app_config.link_key
  scopes: jsonb('scopes').$type<string[]>().notNull(),
  weightOwner: text('weight_owner', { enum: ['remote', 'local'] }).notNull().default('remote'),
  etag: text('etag'),
  lastSyncAt: ts('last_sync_at'),
  lastError: text('last_error'),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('app_links_user_app_uq').on(t.userId, t.app)])

export const trainingDays = pgTable('training_days', {
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  date: date('date', { mode: 'string' }).notNull(),
  planned: text('planned'),                 // routine name | 'rest' | null
  workouts: jsonb('workouts').notNull().default([]),   // opengym.training.v1 items
  syncedAt: ts('synced_at').notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.userId, t.date] })])
```

Migration copies `opengym_links` into `app_links` (encrypting the token) and its `workouts`/`plan` blobs into
`training_days`, then drops the old table one release later. **Why:** the blob grows forever and cannot be
queried by date range; a plain-text session token in the DB is the B9 risk.

## 8. Passkeys

```ts
export const passkeys = pgTable('passkeys', {
  id: text('id').primaryKey(),             // credential id (base64url)
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  publicKey: text('public_key').notNull(),
  counter: integer('counter').notNull().default(0),
  transports: jsonb('transports').$type<string[]>(),
  name: text('name'),
  createdAt: createdAt(),
  lastUsedAt: ts('last_used_at'),
})
// users.password_hash becomes nullable (passkey-only accounts)
```

Same model as openGym's `passkeys-store.js`. `RP_ID` env so operators hosting both apps under one domain
can share credentials.

## 9. Imports and exports

```ts
// import_runs: add  userId uuid null (user imports vs operator imports), kind text ('mfp'|'cronometer'|'csv'|...)
// diary_entries: add  importRunId integer null  → lets a user undo one import
```

**Why:** "undo that import" is the safety net that makes people try a MyFitnessPal import at all.

## 10. Small ones

- `users.settings.weekStartsOn` (0/1) for the week strip and weekly averages.
- `users.settings.fasting` `{ enabled, window: '16:8', start: '20:00' }`, no table needed.
- `body_measurements` (waist, body fat %) only if openGym does not take it: keep one owner.

## What not to change

- Keep nutrients as jsonb maps with "absent = unknown". It is the app's best idea.
- Keep snapshots. Every new table that logs something gets one.
- Do not share a database with openGym, even on the same Postgres server.
