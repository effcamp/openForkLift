# openNutrition roadmap (proposal, 2026-10-15)

Tags: **UI** look, **UX** flow/speed, **F** feature, **S** settings, **DB** schema.
Effort in focused days. Value and risk: H/M/L. ⚡ = quick win (≤ 1 day).
Sources: CURRENT-STATE.md (bugs B1 to B14), COMPETITORS.md (ideas 1 to 10), INTEGRATION.md, DB-CHANGES.md.

## Top 10 quick wins

| # | Change | Tags | Days | Value | Risk | Files |
| --- | --- | --- | --- | --- | --- | --- |
| ⚡1 | Streak counts from yesterday when today is still empty (B1) | UX | 0.1 | M | L | `src/modules/analytics/service.ts`, `tests/integration/analytics.test.ts` |
| ⚡2 | Calorie chart: today drawn as a dashed "so far" point, not a cliff (B2) | UI | 0.3 | M | L | `src/components/LineChart.tsx`, `src/app/(app)/stats/page.tsx` |
| ⚡3 | Heatmap first month label not clipped (B3) | UI | 0.1 | L | L | `src/components/Heatmap.tsx`, `globals.css` |
| ⚡4 | Search ranking: short/common names first, "raw/whole" boost, own history boost (B4) | UX | 1 | H | M | `src/modules/foods/service.ts`, `foods/text.ts`, `tests/integration/foods.test.ts` |
| ⚡5 | Food sheet defaults to the last unit used, else grams (B7) | UX | 0.3 | H | L | `src/components/FoodSheet.tsx` |
| ⚡6 | Server-side onboarding redirect, no Today flash (B8) | UX | 0.3 | L | L | `src/app/(app)/layout.tsx`, `src/components/OnboardGate.tsx` |
| ⚡7 | CSV export (diary, weights, intakes) next to JSON (B12) | F | 0.5 | M | L | `src/app/api/v1/me/export/route.ts`, `modules/account/service.ts`, settings data page |
| ⚡8 | One tip at a time (queue), never more than one banner per screen (B11) | UI | 0.3 | L | L | `src/components/ui.tsx` (`Tip`) |
| ⚡9 | Operator privacy fields via env (`PRIVACY_OPERATOR`, `PRIVACY_CONTACT`) instead of [brackets] (B13) | S | 0.3 | M | L | `src/app/(public)/privacy/page.tsx`, `src/server/config.ts`, `.env.example` |
| ⚡10 | Tap-count e2e ("Food Logging Speed Index"): search 1 item ≤ 6 taps, scan ≤ 4, quick add ≤ 4, repeat ≤ 2 | UX | 1 | H | L | `e2e/speed.spec.ts` |

## Phase A: logging speed and data (2 to 3 weeks)

| Change | Tags | Days | Value | Risk | Files |
| --- | --- | --- | --- | --- | --- |
| Import SR Legacy + FNDDS + Swiss into prod (script ready, owner runs it) | DB | 0.2 | H | L | `scripts/.import-prod.sh` |
| `commonName` + curated names for the top 500 foods (EN + DE) | DB UX | 2 | H | L | `src/db/schema.ts`, `seed/common-names.csv`, `foods/terms.ts` |
| Per-user servings ("my scoop = 32 g") | DB UX | 1.5 | H | L | schema, `FoodSheet.tsx`, `modules/foods/service.ts` |
| Multi-add: tick several foods, one Log button | UX | 1.5 | H | M | `FoodBrowser.tsx`, `diary/entries` (batch) |
| Label scanner: photo of the nutrition table → prefilled "Add a product" form (Ollama, strict JSON) | F | 3 | H | M | `modules/ai/*`, `contribute/page.tsx` |
| AI photo: "added fat or sauce?" chip and map items to real foods first (already partly) | UX | 1 | M | L | `photo/page.tsx`, `modules/ai/service.ts` |
| Voice / free text quick log ("2 eggs and a toast") through the same matcher | F | 2 | M | M | new `modules/ai/text.ts`, Add screen |
| MyFitnessPal / Cronometer / Yazio CSV import with undo | F DB | 3 | H | M | `scripts/import/*`, new settings page, `import_runs` |

## Phase B: coaching for people who lift (3 weeks)

| Change | Tags | Days | Value | Risk | Files |
| --- | --- | --- | --- | --- | --- |
| Trend weight (EWMA) everywhere weight is shown | UI | 1 | H | L | `lib/client/weightTrend.ts`, Stats |
| Adaptive expenditure estimate, nightly + on demand (COMPETITORS §5) | F DB | 4 | H | M | new `modules/expenditure/*`, schema, `instrumentation.ts` |
| Weekly check-in screen with "why it changed" and accept/edit/skip | UX F | 3 | H | M | new `/checkin`, `check_ins` |
| Targets per weekday and per training/rest day | S DB | 2.5 | H | M | schema, `lib/targets.ts`, settings targets |
| Macro modes: grams, % of energy, g/kg body weight for protein | S | 1 | M | L | settings targets, `lib/targets.ts` |
| Fasting window (display + reminder), off by default | F S | 1.5 | L | L | settings, Today |

## Phase C: openGym link done right (2 weeks, see INTEGRATION.md)

| Change | Tags | Days | Value | Risk | Files |
| --- | --- | --- | --- | --- | --- |
| Scoped app-link token in openGym + new read endpoints (openGym change) | F | 2 | H | M | openGym `api/server.js`, `device-link.js`, settings |
| `app_links` + `training_days`, encrypted token, ETag sync | DB | 2 | H | M | schema, `modules/integration/*` |
| Weight owner + write-through to openGym | F | 1.5 | M | M | integration, weight sheet |
| `opennutrition.today.v1` + "Fuel" line in openGym + workout-finish protein | F UI | 3 | H | L | `integration/today`, openGym Home + finish sheet |
| Post-workout protein nudge (push, opt-in) | F | 1 | M | L | `modules/push/service.ts` |

## Phase D: native and polish (4+ weeks)

| Change | Tags | Days | Value | Risk | Files |
| --- | --- | --- | --- | --- | --- |
| Passkeys (same model as openGym), passwords stay as fallback | F DB | 3 | H | M | `modules/account`, auth pages, schema |
| Sync-ready rows (`rev`, tombstones) + `/api/v1/changes` | DB | 2 | H | M | schema, all write services |
| Capacitor shell, Health writes (nutrition, water), reads (weight, workouts, active energy) | F | 8 | H | H | new `android/`, `ios/`, `lib/client/health.ts` |
| Widgets (kcal + protein left) | UI F | 3 | M | M | native |
| Recipe URL import (schema.org) + nested recipes + Mealie connector | F DB | 4 | M | M | `modules/recipes/*`, schema |
| Coach share (read-only role for a trainer on the same instance) | F | 2 | M | M | account, diary routes |
| Own logo + app icon (sibling of openGym's mark), drop screen subtitles | UI | 1 | M | L | `public/icons`, `Logo.tsx`, page headers |
| Shared kit with openGym (CSS tokens, icons, chart maths) | UI | 3 | M | M | both repos |
| Local-only mode spike (PGlite in the browser) | F | 2 | H | H | spike branch |

## Not doing (on purpose)

- Social feed, challenges, friends: off-brand for a self-hosted privacy app.
- "Eat back" exercise calories: double counts once expenditure is adaptive.
- Restaurant chain database: no open source of it; users can add products.
- Paywalls of any kind.

## Suggested UI copy (EN / DE)

| Where | EN | DE |
| --- | --- | --- |
| Streak at 0 in the morning | "6 days in a row. Today is still open." | "6 Tage am Stück. Heute ist noch offen." |
| Training-day pill | "Leg day. 250 kcal more, mostly carbs." | "Beintag. 250 kcal mehr, vor allem Kohlenhydrate." |
| Rest-day pill | "Rest day. The pasta can wait." | "Ruhetag. Die Pasta kann warten." |
| Post-workout nudge | "Good session. 23 g protein since then, a shake would fix that." | "Gutes Training. Seitdem 23 g Protein, ein Shake würde das regeln." |
| Check-in title | "Your weekly check-in" | "Dein Wochen-Check" |
| Check-in "why" | "You ate 2,480 kcal a day and your trend dropped 0.3 kg. So you burn about 2,800." | "Du hast im Schnitt 2'480 kcal gegessen und dein Trend sank um 0,3 kg. Du verbrauchst also etwa 2'800." |
| Not enough data | "Two more weigh-ins and we can do the maths." | "Noch zwei Wägungen, dann können wir rechnen." |
| Import undo | "Imported 1,204 entries. Changed your mind? Undo." | "1'204 Einträge importiert. Doch nicht? Rückgängig." |
| openGym fuel line | "Fuel 1,840 / 2,600 kcal · Protein 120 / 170 g" | "Energie 1'840 / 2'600 kcal · Protein 120 / 170 g" |
| Link consent | "openNutrition wants to read your weight, workouts and plan. It can't change your workouts." | "openNutrition möchte Gewicht, Trainings und Plan lesen. Trainings ändern kann es nicht." |
