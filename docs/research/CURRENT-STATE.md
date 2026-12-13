# openNutrition today (2026-10-15)

Snapshot of `main` at `6984bf5` ("Same as yesterday, sturdier offline start..."), measured on a fresh PGlite
database with the bundled seed (USDA Foundation 363 foods, 14 DSLD labels), `next start` on pve, headless
Chromium 390x844 @2x, light and dark. Screenshots are in `screens/` (file names below). The seed user had
30 days of food, 18 weigh-ins, targets and one creatine schedule.

## 1. What it is in one paragraph

A self-hosted Next.js 16 PWA for food, drinks, supplements and body weight, built for people who train. One
process serves the UI and a versioned JSON API (`/api/v1`), Postgres through Drizzle (PGlite in tests/dev).
Strong points: honest numbers (unknown stays unknown, partial sums shown as "≥"), snapshots on every logged
entry, supplements with compound vs elemental maths, an offline write queue with server idempotency, local AI
meal photos through Ollama, and a read-only link to openGym (weight, goal weight, workouts, plan). It looks
like openGym (same CSS vocabulary: card/sect/lrow/btn/chip/seg/sheet/#tabbar).

## 2. Screens

Tab bar (same order idea as openGym): **Today · Supplements · [+ Track] · Stats · Foods**.

| Screen | Route | Screenshot | What it does |
| --- | --- | --- | --- |
| Sign in / register | `/login`, `/register` | `00-login`, `01-register` | Email + password (min 10 chars). First account becomes admin. |
| Setup survey | `/welcome` | `02b-welcome-full` | Goal, pace, sex, birth year, height, everyday activity, training days. Mifflin-St Jeor suggestion. |
| Today | `/` | `03-today-empty`, `10-today-*`, `10-today-full` | Week strip with rings per day, swipeable overview card (rings + kcal + 3 macros + fat bar + "More nutrients"), drinks card, meal sections, openGym training chip, weight. Gear icon top right. |
| Calendar | `/calendar` | `11-calendar-*` | Week / month / year with Apple-Fitness-style rings per day, dumbbell on openGym training days. |
| Track sheet | (+ in tab bar) | `42-add-sheet` | Food, Scan, Photo, Supplement; due supplements; "Eat again" one-tap list; "Repeat yesterday"; drinks +250/+500/Other. |
| Add food | `/add?meal=` | `12-add-*`, `40-search-results` | Meal + day pickers, search, Scan/Photo/Quick tiles, Recent/Favourites/Recipes/Meals tabs, + logs last portion. |
| Food sheet | (sheet) | `41-food-sheet` | Stepper, unit select, ½/1/1½/2/3 chips, kcal + macros, meal/day, all nutrients, estimate & source, Log button with kcal. |
| Foods | `/foods` | `13-foods-light` | Browse by USDA category, Recent, Favourites, Recipes, Mine; Scan / New recipe / Add product. |
| Scan | `/scan` | `14-scan-light` | Camera (BarcodeDetector or ZXing), manual code entry, local then Open Food Facts, contribute when missing. |
| Meal photo | `/photo` | `15-photo-light` | Take/choose photo, provider notice, tips, AI job with polling, confirm per item. |
| Supplements | `/supplements` | `16-supplements-*`, `16-supplements-full` | Due today (Take), stack, reminders switch, history. |
| New supplement | `/supplements/new` | `17-supplement-new-light` | Enter from label: ingredients with amount basis (nutrient / compound / ingredient). |
| Stats | `/stats` | `04-stats-empty`, `18-stats-*`, `18-stats-full` | Tiles (logged days, streak, average, weight change), goal heatmap 12 months, 1W/1M/3M/1Y calorie chart, macros, weight chart with goal + trend + ETA. |
| Settings | `/settings`, `/settings/[page]` | `19`..`28` | Profile, Daily targets, Rings, Drinks & reminders, Meals, Supplements, Language & units, Appearance, AI meal photos, Your data (openGym link, export, privacy, tokens), Run setup again, About, Account. |
| Admin | `/admin` | `29-admin-light` | Review contributed products. |
| Contribute | `/contribute` | `30-contribute-light` | Add a missing product per 100 g / 100 ml. |
| About / Privacy | `/about`, `/privacy` | `31`, `32` | Data sources with licences; privacy template with [brackets]. |
| Recipe | `/recipes/[id]` | (not shot) | Ingredients, servings, cooked weight. |
| Offline | `/offline` + SW | `50-offline-stats` | Cached screens keep working offline (verified: Stats rendered with the network cut). |

## 3. Settings (all of them)

| Group | Setting | Stored in |
| --- | --- | --- |
| Targets | energy, protein, carbs, fat, fibre, sugars, sodium, water; valid-from date; macro % shown | `nutrition_targets` (versioned by date) |
| Rings | up to 4 rings, metric (energy/protein/carbs/fat/fibre/water/supplements) + colour | `users.settings.rings` |
| Drinks | water goal, water reminders (from, to, every N min) | `targets.water`, `settings.waterReminders` |
| Meals | rename / add / remove meal slots (max 10) | `settings.mealSlots` |
| Supplements | remind me of doses | `settings.supplementReminders` |
| Language & units | en/de, metric/imperial, kcal/kJ | `users.locale/unit_system/energy_unit` |
| Appearance | system / dark / light | `users.theme` |
| AI photos | provider (admin: off / Ollama / online service with presets), consent, photo retention days | `app_config.ai`, `settings.aiPhotoConsent/photoRetentionDays` |
| Your data | openGym link (find + pairing code), JSON export, privacy, personal tokens (`summary:read`) | `opengym_links`, `api_tokens` |
| Account | name, password, sessions, sign out others, delete account | `users`, `sessions` |
| Hidden | onboarded, timezone, profile (survey answers), targetWeightKg + source, showMicronutrients | `users.settings` |

## 4. Database (Drizzle, 22 tables, 7 migrations)

`users`, `sessions`, `api_tokens`, `nutrition_targets`, `import_runs`, `foods`, `food_barcodes`,
`favourite_foods`, `recent_searches`, `recipes`, `recipe_ingredients`, `diary_entries`, `saved_meals`,
`supplements`, `supplement_ingredients`, `user_supplements`, `supplement_intakes`, `body_weights`,
`opengym_links`, `ai_analyses`, `push_subscriptions`, `app_config`, `idempotency_keys`.

Design rules worth keeping: nutrients as jsonb keyed by registry code in canonical units, absent = unknown;
snapshots on diary entries, recipe ingredients and intakes; UUIDs everywhere; per-user cascade deletes.

Gaps: no `updated_at`/tombstones on diary rows (no incremental sync possible), targets are one row per date
(no weekday or training-day variants), no expenditure/check-in history, recipes cannot nest recipes, no
per-user custom serving sizes on catalogue foods, workouts from openGym are a jsonb blob on `opengym_links`.

## 5. API (63 route files under `/api/v1`)

auth (register, login, logout) · me (profile, password, sessions, targets, tokens, export) · foods (search,
categories, recent, recent-searches, external-search, CRUD, duplicate(s)) · barcode/{code} · favourites ·
diary ({date}, entries CRUD, duplicate, copy) · saved-meals (+log) · recipes · supplements (search, CRUD,
compounds, barcode, DSLD search + label) · stack · intakes · body-weights · analytics (history, rings) ·
ai (status, analyze, analyses/{id}, photo, confirm) · admin (ai, ai/models, ai/test, contributions) · push
(subscribe, test) · integration (summary, opengym, opengym/discover, /sync, /training) · sources · health.

Server timings on pve (warm, seeded): `/` 33 ms, `/stats` 90 ms, diary day 87 ms, food search 98 ms,
60-day history 284 ms, rings month 89 ms. Pages are small shells (10 KB) that fetch after hydration, so the
perceived load is the client waterfall (about 1.5 to 2.5 s to network idle on a cold tab in headless Chrome).

## 6. Bugs and rough edges found

| # | Where | What | Severity |
| --- | --- | --- | --- |
| B1 | Stats tile "In a row" | Streak counts back from today, so it is **0 every morning** until something is logged (26/30 days logged, streak 0). Should start from yesterday when today is empty. `src/modules/analytics/service.ts:122` | medium |
| B2 | Stats calorie chart | Today's half-logged day is drawn as a real data point, so the line always dives at the right end (`18-stats-light`). Draw today dashed or leave it out of the line. | medium |
| B3 | Stats heatmap | First month label is clipped ("ay" for May) on 390 px (`04-stats-empty`, `18-stats-*`). | low |
| B4 | Search ranking | "banana" → "Bananas, **overripe**, raw"; "apple" → "Apple **juice**"; "oats" → steel cut; "chicken" → wing first. Plain, common forms should win (shorter name, "raw"/"whole" boost, user's history). | high (logging speed) |
| B5 | Catalogue | USDA Foundation names are long and clunky ("Rice, white, long grain, unenriched, raw") and only 363 foods; cooked rice, pizza, bread barely exist until SR Legacy/FNDDS/Swiss are imported (import script waits for the owner). | high |
| B6 | Food sheet | Raw chicken shows carbs "?" (USDA leaves it out). Honest, but noisy: a source-level "absent means 0 for macros" rule for Foundation/SR Legacy meat would remove most question marks. | low |
| B7 | Food sheet | Default unit "1 reference serving (114 g)" for chicken wing: lifters weigh in grams; default to the last unit used, else 100 g. | medium |
| B8 | First start | A new account sees Today for a moment before the client-side OnboardGate sends it to `/welcome` (gate waits for `/me/targets`). Move the check to the server layout. | low |
| B9 | Integration | The pairing code is redeemed for a **full openGym session token** (same power as a paired phone: it could write `/api/data`). openNutrition only reads, but a leaked token from its DB is a full account takeover in openGym. Needs a read-only scope in openGym. | high (security) |
| B10 | Login | Password only. openGym's main sign-in is passkeys; same users expect the same here. | medium |
| B11 | Tip banners | Three different first-run tips stack at the top of Today/Add/Supplements and push content below the fold on a 844 px screen. | low |
| B12 | Export | JSON only, no CSV, and no import from MyFitnessPal / Cronometer / Yazio. Switching is the #1 onboarding hurdle. | medium |
| B13 | Privacy page | Ships with [brackets] placeholders visible to users on a live instance. | low |
| B15 | Today overview | With a 4-digit energy value the target is cut off: "1,633 /2,6..." on a 390 px phone (`screens/today-dark-real.png`). Drop the target to a second line or shorten to "/2.6k". | medium |
| B14 | `next start` | Logs `"next start" does not work with output: standalone`. Harmless for screenshots, but README should say `node .next/standalone/server.js`. | low |

## 7. Look and feel vs openGym

Very close already (cards, list rows, segmented controls, sheets, tab bar with centre +, swipe rows, the
stats components were ported 1:1). Differences worth fixing:

- Logo/icon is a generic apple; openGym has its own mark. Brand family is not obvious side by side.
- Large titles plus a subtitle ("Progress and history", "Browse, search, log") are a pattern openGym
  dropped on most screens.
- Accent green for primary is fine, but disabled primary buttons are pale green (looks like a loading state).
- Dark mode is pure black background with dark grey cards like openGym; the heatmap and ring track
  colours are a bit low contrast in dark (`18-stats-dark`).

## 8. Empty, error and offline states

| State | Status |
| --- | --- |
| Empty Today | Good: zero values, "Set your targets", drink card, empty meals as one line with "Same as yesterday". |
| Empty Stats | Good: "Not enough history yet" with a hint (`04-stats-empty`). |
| Empty supplements | Good, Track sheet hides "Due now" when nothing is due. |
| Errors | Localised `(app)/error.tsx`; API errors go through `errorText()`, not raw server text. |
| Offline | Outbox for writes, cached reads, pending entries with a clock icon, offline banner. Verified Stats offline. |
| Missing: | no state for "openGym unreachable" beyond a text line; no empty state for Foods → Mine; scan without camera only says "No camera available here". |

## 9. Tests

`npm test`: 170 test cases in 18 files (Vitest + PGlite). `npm run test:e2e`: 15 Playwright flows,
including a real barcode scan from a fake camera, offline logging and touch swipes. i18n: 775 keys in
en and de (compiler forces German to define all of them).
