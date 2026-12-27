# Feature inventory (Phase 1)

_Written 2026-12-13 from upstream openGym `97f0c91` and openNutrition `d49f618`. A proposal: every
**Call** here is a suggestion, and the owner makes the final call. Once decided, edit the row and drop
the "ask"._

**Progress: [#57](https://github.com/effcamp/openForkLift/issues/57)** tracks every row below through
Waves 1–3: done (with its PR), in progress, planned, or deferred. The **Call** column here records the
decision; #57 records whether it has landed.

Sources read, in the upstream repos: both READMEs, both `docs/` folders, the CHANGELOGs, openGym's
`frontend/src/views`, `frontend/src/lib`, `api/openapi.yaml`, `mcp/src`, openNutrition's
`src/app` pages and `/api/v1` routes, and both apps' Android native code.

## Decided so far

- 2026-12-13: the headline calls are accepted: keep the training logic and nutrition maths, do the
  rewrites listed under each area, and cut multi-user, iOS, the Apple/Garmin/Zepp watches, the AI
  coach and the extra deployment targets. Deployment stays a basic docker compose for one server,
  with nothing hard-coded.
- 2026-12-13: exercise media (catalogue pictures and animations) and AI meal photos / label scanner:
  **cut**. The label scanner came back on 2026-12-15 without AI: the phone reads the label itself (#223).
- 2026-12-13: second round of answers recorded in each row and in [Open questions](#open-questions).
  Training modes (circuits, bands, tempo, ladders) are kept for now, **to be revisited after a few
  weeks of real use**. Charts and progress views stay; only the gamification and recaps are cut.
- 2026-12-13: final round answered; no open questions left. To revisit after real use: training
  modes (2), widget and check-in (28).

## How to read this

- **Where** is where upstream had it when this was written: `gym/…` is openGym's tree and `nut/…`
  openNutrition's. Our code has moved to `src/` since (CLAUDE.md, *Where things live*).
- **Call**:
  - **keep**: we want it and upstream's logic is good. Port it (usually a pure helper plus its tests)
    with little change.
  - **rewrite**: we want the feature, but it has to change shape for our setup (Postgres, one app,
    Android only, Health Connect hub, MCP). Upstream is the reference, not the code.
  - **cut**: not built. Usually because it serves multi-user, iOS, app stores or watches.
  - **ask**: could go either way; the question is in the "Why" column and repeated in
    [Open questions](#open-questions).
- Judged against PLAN.md's goals: **single user, Android only, offline-first, NAS sync, Health Connect,
  Claude via MCP**.

---

## 1. Workouts (logging a session)

| Feature | What it does | Where | Call | Why |
|---|---|---|---|---|
| Guided session | Today's workout starts itself, weights pre-filled from last time, PRs detected live | `gym/frontend/src/views/Workout.tsx`, `lib/session-start.ts`, `lib/workout-model.ts` | keep | The heart of the app |
| Finish workout | Reduces a finished session back into state: weights advance, records update | `gym/frontend/src/lib/finish-workout.ts` | keep | Core training logic, well tested |
| Card / list / focus views | Three layouts of the workout screen | `views/Workout.tsx`, `views/FocusView.jsx`, `components/LayoutPick.jsx` | rewrite | Decided 2026-12-13: one layout, the list (whole workout on one page) |
| Rest timer | Per-exercise rest up to 15 min, picked from the usual times, with − / + or typed (#166), screen flash, sounds, vibration | `components/RestTimer.tsx`, `lib/rest-alert.ts`, `lib/rest-next.ts` | keep | Used every set |
| Rest timer in the notification shade | Foreground service with countdown and buttons (log set, skip rest) | `gym/frontend/android/…/RestTimerService.java`, `WorkoutCard.java`, `WorkoutNotification.java` | keep | Android-native, works with the screen off |
| Supersets, drop sets, rest-pause, pyramids | Grouped exercises and set intensifiers | `lib/supersetFlow.ts`, `lib/superset-meta.ts`, `lib/pyramid.ts` | keep | Common training structures. During a workout an exercise joins or leaves any superset from its ⋯ menu (#568, `packages/core/live-supersets.ts`) |
| Circuits, AMRAP, EMOM, intervals | A group that runs on the clock | `lib/circuit.ts`, `components/CircuitPlayer.tsx` | keep | Decided 2026-12-13: keep; revisit after real use |
| Timed, cardio, distance, incline | Planks and hangs by time, cardio by time/speed/distance/incline | `lib/duration.ts`, `lib/distance.ts`, `lib/speed.ts`, `lib/incline.ts`, `lib/cardio-kind.ts` | keep | Needed for a full log |
| Effort (RIR/RPE) | Optional effort column, colour-coded | `lib/effort.ts` | keep | Feeds progression and Claude's analysis |
| Per-side reps, bodyweight load, assisted, dip belt | Unilateral work, bodyweight exercises that carry body weight | `lib/bw-load.ts`, `lib/per-set.ts` | keep | Correct volume numbers need it |
| Resistance bands | Name which bands a set used | `lib/bands.ts`, `components/Bands.tsx` | keep | Decided 2026-12-13: keep; revisit after real use |
| Tempo | Tempo prescription per exercise | `lib/tempo.ts`, `components/Tempo.tsx` | keep | Decided 2026-12-13: keep; revisit after real use |
| Set notes, set tags, set records, set trend | Notes per set, tags (failure etc.), per-set PRs, "up from last time" | `lib/set-notes.ts`, `lib/set-tags.ts`, `lib/set-records.ts`, `lib/set-trend.ts` | keep | Small, useful, good input for MCP |
| Swipe to delete / copy a set, undo | Gestures on set rows | `components/SwipeRow.tsx`, `lib/use-swipe-row.ts` | keep | Fast logging |
| Backup exercise ("machine taken") | Planned substitute swaps in, keeps sets/reps | `lib/active-exercise-swap.ts`, `lib/exercise-substitutes.ts` | keep | Decided 2026-12-13: keep. Also covers an ad-hoc swap mid-workout to a suggested variation from the same movement family (e.g. another curl) when a machine is taken or time is short |
| Pause a workout, forgotten-workout detection | Pause the clock; notice a session left running | `lib/workout-pause.ts`, `lib/forgotten-workout.ts` | keep | Keeps durations honest |
| Live session volume | Volume shown at the end of the progress bar | `views/Workout.tsx` | keep | Trivial |
| Keep screen awake | Wake lock while training | `lib/wakelock.ts` | keep | Trivial |
| Spoken cues / voice | Text-to-speech for next set, rest over | `lib/spoken-cues.js`, `lib/voice-clips.js`, `SpeechCue.java` | cut | Decided 2026-12-13: cut |
| Own reminder sounds | Pick or upload rest-alert sounds | `lib/user-sounds.ts`, `components/OwnSounds.jsx` | cut | Polish; one good default sound is enough |
| Form videos per set | Film a set, attach it to the set | `lib/set-videos.js`, `components/SetVideo.jsx` | cut | Decided 2026-12-13: cut |
| Live heart rate during a workout | From the watch via the health store | `components/LiveHeartRate.jsx` | later | Decided 2026-12-13: probably not needed; revisit later |
| Daily form check-in | One tap once a day, on Home or before a workout: all good, or what is wrong (tired, sore and where, stressed or a headache). A day without an answer counts as fine. Sleep comes from the watch, and *Slept badly* or *Slept well* wins over it (#631). "Go lighter" went: an easy session (#549) is offered beside *Short on time*, never by the check-in | `lib/daily-form.ts`, `components/DailyCheckinCard.tsx`, `components/DailyFormCard.tsx` | rewrite | Good idea; sleep/HR should come from health-api, not be typed |
| Ask the Coach mid-workout | AI adapts the session in progress | `lib/coach-adapt.js`, `components/WorkoutCoachSheet.jsx` | cut | AI coach is cut (§13). Leftovers went in #69: the secure storage stays as `lib/secure-store.ts`, and `api/coach/core`, which only a test still read, went in the server TypeScript pass. The change engine, last used by "go lighter", went in #549 |

## 2. History and editing

| Feature | What it does | Where | Call | Why |
|---|---|---|---|---|
| History list | Past workouts by day | `views/History.tsx`, `lib/history.ts` | keep | Core |
| Edit / move / delete a past workout | Fix sets, change date, delete; records re-read from history | `lib/session-edit.ts`, `lib/workout-date.ts`, `lib/delete-workouts.ts` | keep | Needed |
| Log a workout after the fact | Enter a session done on paper | `lib/log-workout.ts` | keep | Also what MCP's `log_workout` uses |
| Typed workout | Paste "Bench 60x8, 60x8" lines, parsed into a session | `lib/typed-workout.ts`, `components/TypedWorkoutSheet.tsx` | keep | Fast entry, and great for Claude to produce |
| Repeat / merge sessions | Repeat a past session; merge two on the same day | `lib/session-repeat.ts`, `lib/session-merge.ts` | keep | Small |
| Journal | All notes (workout, set, exercise, day, check-in) in one feed | `views/Journal.tsx`, `lib/journal.ts` | rewrite | Decided 2026-12-13: MCP tool only, no in-app view |
| Day notes, day photos | A note or photo on a rest day | `lib/day-notes.ts`, `lib/day-photos.js` | rewrite | Decided 2026-12-13: one day note shared by gym and nutrition |

## 3. Routines, plans and programmes

| Feature | What it does | Where | Call | Why |
|---|---|---|---|---|
| Routines and routine editor | Exercises, sets, reps, rest, warm-ups per slot; drag to reorder | `views/RoutineEdit.tsx`, `lib/routines.ts`, `lib/routine-write.ts` | keep | Core |
| Weekly plan | A routine per weekday, week starts Mon or Sun | `views/Plan.tsx` | keep | Core |
| Rotation | A, B, C, A… regardless of weekday | `lib/rotation.ts` | keep | Common way to run a split |
| Move a session to another day | Without changing the plan | `views/Plan.tsx` | keep | Small |
| Programmes | Blocks of 1–16 weeks with per-week %1RM/RPE and deload weeks | `views/Programmes.tsx`, `lib/programmes.ts` | keep | Real periodisation |
| Planned deloads | Deload cycle | `lib/deload-cycle.ts`, `components/DeloadCard.tsx` | keep | Part of progression |
| Starter plans | PPL, Upper/Lower, Full Body, 5×5 | `lib/starter.js`, `gym/routines/` | cut | Decided 2026-12-13: cut; owner writes their own routines and splits |
| Routine folders, favourites, backups | Organise routines, keep copies before edits | `lib/routine-folders.ts`, `lib/routine-favs.ts`, `lib/routine-backups.ts` | keep | Decided 2026-12-13: keep, for organising own routines |
| Routine from a workout | Save a logged session as a routine | `components/RoutineFromWorkout.tsx` | keep | Small |
| Muscle map per session | Tiny body map of what a routine works | `components/MiniBodyMap.tsx`, `lib/muscles.ts` | keep | Cheap with the body map (§4) |
| Session builder | Build an ad-hoc session | `components/SessionBuilder.tsx`, `lib/session-builder.ts` | keep | Unplanned days |
| Share a plan (file, link, QR) | Export/import a routine for someone else | `lib/plan-share.js`, `lib/routine-link.js`, `components/RoutineShare.jsx` | cut | Single user. JSON export covers backup. Removed in #62 |
| Print a plan as PDF | Printable plan | `components/PrintPlanSheet.jsx`, `PrintPlugin.java` | cut | Rarely needed |
| Routines library (opengym.ch) and server community library | Browse and copy others' routines | `views/Community.jsx`, `gym/api/library/`, `docs/ROUTINES_LIBRARY.md` | cut | Multi-user / upstream service |

## 4. Exercises

| Feature | What it does | Where | Call | Why |
|---|---|---|---|---|
| Exercise catalogue (text) | 5,632 exercises: names, muscles, equipment, instructions, i18n | `catalogue/exercises`, `scripts/catalogue/build.mjs`, `lib/exercises.ts` | keep | AGPL text, the base of the library. Moves into Postgres (gym schema) or stays a bundled JSON |
| Exercise media (stills, animations) | 180 px in repo; bigger only in packaged apps | `gym/catalogue/media`, `lib/anim-packs.js` | cut (done, #40) | Decided 2026-12-13: not needed. Also licensed from Gym visual, not AGPL, so dropping them simplifies the licence. The empty square went in #163: a search button beside the name opens Google in the phone's browser instead |
| Library browse and search | Search with typo tolerance, filter by equipment, browse by muscle on a body map | `views/Library.tsx`, `views/Muscles.tsx`, `components/BodyMap.tsx`, `lib/typo-check.ts` | keep | Core |
| Custom exercises with photo/GIF/video | Own exercises, EXIF location stripped | `components/CustomMediaField.tsx`, `lib/media-ingest.ts`, `gym/api/media.ts` | rewrite | Custom exercises yes; their own photos/videos **ask** (catalogue media are cut) |
| Aliases, merge, similar exercises | Own names for exercises; merge duplicates; "similar" suggestions | `lib/exercise-aliases.ts`, `lib/exercise-merge.ts`, `lib/similar-exercises.ts` | keep | Small, useful after imports |
| kg or lb per exercise | Unit per exercise | `lib/ex-unit.ts` | keep | Some machines are in lb |
| Calisthenics ladders | Easier→harder chains; progression names the next rung | `lib/ladders.ts` | keep | Decided 2026-12-13: keep; revisit after real use |
| YouTube links | Link a video to an exercise | `lib/youtube.js` | cut | Security cleanup (item 8): the embedded player and "Watch on YouTube" search are removed; a video link of an exercise still opens outside the app |

## 5. Progression, equipment and warm-ups

| Feature | What it does | Where | Call | Why |
|---|---|---|---|---|
| Progression engine | Linear, Greyskull LP, double, triple, time-based; explains each target; stalls → deload | `lib/progression.ts`, `lib/progression-copy.ts`, `lib/rep-range.ts` | keep | Best part of openGym; pure and tested |
| Estimated 1RM | Several formulas, per-exercise curve | `lib/onerm.ts` | keep | Feeds stats, nutrition check-in, MCP |
| Automatic warm-ups | Warm-up ramp by load, rounded to the gym's plates | `lib/warmup-ramp.ts`, `lib/warmup-snap.ts` | keep | Saves thinking |
| Plate math | Plates per side for barbell, EZ, trap bar, Smith | `lib/plates.ts`, `lib/plate-text.ts` | keep | Used every session |
| Equipment per gym | Each gym has its own plates, dumbbells, bars, machine stacks | `lib/equipment.ts`, `lib/gym-inventory.ts`, `lib/dumbbells.ts`, `components/MachinePicker.tsx` | keep | Weights you can actually load |
| Auto-switch gym on arrival | Location makes a gym's equipment active | `lib/gym-auto.js` | cut (done, #45) | Decided 2026-12-13: cut (no background location, security decision) |
| Weight step | Rounding step per profile/exercise | `lib/weight-step.ts` | keep | Small |

## 6. Stats and progress

| Feature | What it does | Where | Call | Why |
|---|---|---|---|---|
| Stats page | Workouts, volume, exercise charts, effort, time | `views/Stats.tsx`, `components/LineChart.tsx`, `components/StatBars.tsx` | rewrite | Want in-app charts; Phase 7 plans Claude-made charts first, in-app later |
| Activity heatmap | Year of training days | `components/Heatmap.tsx` | keep | Cheap |
| Muscle map: volume, recovery, untrained | Three-mode body map | `lib/recovery.ts`, `lib/recovery-view.ts`, `lib/muscle-targets.ts` | keep | Good model, pure |
| Weekly sets per muscle | Sets per muscle this week vs target | `components/WeeklySets.tsx` | keep | Also an MCP summary |
| Structural balance | Poliquin / Thibaudeau / ATG ratios | `views/StructuralBalance.tsx`, `lib/structuralBalance.ts` | keep | Pure, cheap |
| Strength levels | Level per lift vs body weight | `lib/strength-level.ts`, `lib/levels.js` | keep | Pure, cheap |
| Relative strength, lifetime volume | Lifts as % of body weight; total ever lifted | `lib/relative-strength.ts`, `lib/lifetime.ts` | keep | Cheap |
| Tools: calculators | %1RM, plate, body calculators | `views/Tools.tsx`, `lib/calculators.ts` | keep | Pure, tested |
| Daily form insights | Compare the days with something wrong, and bad nights, with all others in how workouts went | `lib/form-insights.ts` | rewrite | Belongs to "useless tracking" (Phase 8), from health-api data |
| Week/month recap, month story, Wrapped (year) | Summaries and a yearly recap with share cards | `lib/recap.js`, `lib/month-story.js`, `lib/wrapped.js`, `gym/api/wrapped.js` | cut | Decided 2026-12-13: cut; Claude writes recaps via MCP. Charts and progress views (Stats page etc.) stay. Removed in Wave 1 |
| Streaks, monthly challenges, trophies | Motivation features | `lib/streak.js`, `lib/challenges.js`, `lib/prizes.js` | cut | Decided 2026-12-13: cut. Removed in Wave 1 (`lib/prizes.js` went with the seasonal themes in #59) |
| Share workout as image | Rendered share card | `lib/share-card.js`, `components/ShareWorkout.jsx` | cut | Single user, private |
| Report (performance PDF) | Printable report | `lib/report.ts`, `components/ReportSheet.jsx` | cut | Claude via MCP covers this |

## 7. Body weight, measurements, photos

Both upstreams track these. In ForkLift they move to **one** body/health module (health-api), fed by
Health Connect (openScale) and manual entry. ForkLift also reads the scale itself over Bluetooth and
saves the weigh-in with all its values (Settings, *Your scale*; PLAN decision 25).

| Feature | What it does | Where | Call | Why |
|---|---|---|---|---|
| Weigh-ins | Manual weight entries | `gym/lib/weigh-ins.ts`, `gym/lib/bodyweight.ts`; `nut/api/v1/body-weights` | rewrite | One store in health-api, deduped with Health Connect records |
| Weigh-in before a workout | Prompt for weight when starting | `gym/lib/weigh-in-check.ts` | cut | Decided 2026-12-13: cut; openScale feeds weight. Removed in Wave 1 |
| Weight chart, goal line, weekly rate | Body-weight chart with lose/gain/hold range | `gym/components/WeightRate.tsx`, `views/Stats.tsx` | rewrite | Merge with nutrition's trend weight |
| Trend weight, goal ETA | Smoothed trend over weigh-ins | `nut/src/lib/expenditure.ts`, `nut/src/app/(app)/stats` | keep | Drives the weekly check-in |
| Body measurements | Circumferences, custom fields with units; nutrition adds Navy body-fat and waist-to-height | `gym/lib/measurements.ts`, `views/Measurements.tsx`; `nut/src/lib/measurements.ts` | rewrite | Two implementations → one in health-api; keep gym's unit rules and nutrition's Navy estimate. New since: a guided round, one spot per screen, and no change is named that the measuring error could make (#552, docs/design/MEASURING.md) |
| Body composition from the scale | Body fat, lean mass from Health Connect | `gym/components/HealthBodyCard.tsx` | rewrite | openScale → Health Connect → health-api (PLAN §Health Connect) |
| Progress photos | Timeline, before/after slider, compare | `views/ProgressPhotos.jsx`, `lib/photo-compare.js` | cut | Decided 2026-12-13: cut, won't be used. Removed in Wave 1 |
| Where the tape goes: a picture and a note | One of each per measuring spot, shown in the guided round | ours, `docs/design/MEASURING.md` | keep | Asked for by the maintainer (#552). Not the progress photos cut above: it shows a place, not a body over time. The first picture stays until it is replaced, there is no series, date line or comparison, and no API token reads it |

## 8. Food diary (openNutrition)

| Feature | What it does | Where | Call | Why |
|---|---|---|---|---|
| Diary by day and meal | Entries per meal, totals | `nut/src/app/(app)/page.tsx`, `/api/v1/diary/*` | rewrite | Core; needs offline-first UI in the Android app (Phase 5). The day start offset is cut (#92, #427): a day starts at midnight |
| Entry snapshots, honest totals | Each entry keeps the food data it was logged with; unknown stays unknown, "≥ x" | `nut/src/lib/nutrients/calc.ts`, `docs/architecture.md` | keep | Correct data model |
| Track button: one entry point | Food, scan, photo, supplements, drinks | `nut/src/components/AddSheet` | cut | Rebuilt in #113, then cut in #308; back as the Diary's floating + (#336), in place of a + on each meal: food, barcode, label, quick entry and describe; drinks and supplements have their cards on the Diary |
| Food search | Ranking that finds everyday foods, dedupe, frequent first | `nut/api/v1/foods`, `docs/architecture.md` (Search) | keep | Hard-won ranking logic; server side |
| Recent, frequent, favourites, recent searches | Shortcuts | `/api/v1/foods/recent`, `/frequent`, `/favourites`, `/recent-searches` | keep | Speed |
| Eat again, repeat yesterday, copy, pick several | Fast logging | `/api/v1/diary/copy`, `/entries/[id]/duplicate` | keep | Speed |
| Describe your meal (no AI) | "2 eggs, a banana and 200 g skyr" → matches via the search | `/api/v1/foods/describe` | keep | Instant, no AI; also a natural MCP tool |
| Usually with (companions) | Offers the butter that always comes with your toast | `/api/v1/diary/companions` | cut | In the app since #94, cut from it on 2026-12-20 (#417): coffee, in every breakfast, kept offering foods for meals that were already complete. The server still answers `diary.companions`, for older apps |
| Meals collapse | none upstream | — | keep | New, asked for 2026-12-16: every meal on the Diary starts as one line (foods, macros, energy) and opens on a tap, its arrow always in the same place (#364). Switch in Settings → Food to start them open |
| Quick entry from macros | Type P/C/F, energy worked out | diary | keep | Small |
| Own portions | "My scoop is 32 g" | `/api/v1/me/servings` | keep | Needed |
| Saved meals | Log a group of foods at once | `/api/v1/saved-meals` | keep | Needed |
| Plan ahead + shopping list | Log up to a week ahead as planned; shopping list from those days | `/api/v1/diary/shopping`, `nut/src/app/(app)/shopping` | keep | Decided 2026-12-13: keep |
| Plan it for me (autoplan) | Build a day from meals you ate, scaled to targets | `/api/v1/diary/autoplan`, `nut/src/lib/mealPlan.ts` | cut | Decided 2026-12-13: cut in-app; Claude via MCP can do it. Removed in #71 (`modules/diary/autoplan.ts`; `lib/mealPlan.ts` is the weekly meal plan, kept with Plan ahead) |
| Most protein per kcal sort | Sort search by protein density | foods search | keep | Trivial |
| Day notes | One line per day | `/api/v1/diary/[date]/note` | keep | Merge with gym's day notes (§2) |
| Drinks and water | Water goal, +250/+500 ml, drinks with sugar/alcohol | `/api/v1/intakes` | keep | Written to Health Connect too |
| Fasting timer | Fasting window | Today card | cut | Decided 2026-12-13: cut. Removed in Wave 1 |
| Calendar with rings | Week/month/year with energy/protein/carbs rings | `nut/src/app/(app)/calendar` | cut | Decided 2026-12-13: cut. Removed in #71; the rings stay on Today and Stats |
| Today layout | Hide and reorder Today cards | `nut/src/lib/todayLayout.ts` | cut | Single user: build the Today you want. Removed in #71: one fixed order, every card shown |

## 9. Foods data, barcode, recipes

| Feature | What it does | Where | Call | Why |
|---|---|---|---|---|
| Barcode scanner | Camera scan → local catalogue → Open Food Facts | `nut/mobile/android/…/OnScanPlugin.java`, `ScanActivity.java`, `/api/v1/barcode/[code]`; gym has ML Kit scanning too (`gym/lib/scan.ts`) | rewrite | One ML Kit scanner in the merged app; server lookup chain kept |
| Pantry | What is at home: put away by scanning one product after the other, logged from, or picked for a recipe; used up things stay findable | ours, `docs/design/PANTRY.md` | keep | Asked for by the maintainer (2026-12-22): scan while putting groceries away, log later |
| A food's page | What was on its package, with one's own note and pictures; a catalogue food is put right by a version of one's own that takes its place | ours, `docs/design/FOOD_DETAILS.md` | keep | Asked for by the maintainer (2026-12-22): the box is thrown away, what stood on it is still wanted |
| Nutri-Score, NOVA | From Open Food Facts | barcode route | keep | Free with OFF data |
| Allergens | 14 label allergens; warns on products you avoid | `nut/src/lib/allergens.ts` | cut | Decided 2026-12-13: cut. Removed in Wave 1 |
| Add a missing product | Contribute a product from its label | `nut/src/app/(app)/contribute`, `/api/v1/admin/contributions` | rewrite | Keep "add product"; drop the admin moderation queue (single user). The admin queue went in #110; adding a product stays |
| Label scanner (AI) | Photograph a nutrition table, AI fills the form | `/api/v1/ai/label` | rewrite | Decided 2026-12-15 (#223): back without AI or a server. The phone reads the photo itself (`gym/lib/label-scan.ts`) and you check the filled form. Supplement labels too, and pictures from the gallery (#347) |
| USDA FoodData Central | Bundled foods (seed) | `nut/seed/`, `scripts/import/usda.ts` | keep | Base database |
| Open Food Facts | Barcode lookups, optional bulk import | `scripts/import/off.ts`, `docs/data-sources.md` | keep | Barcodes |
| Swiss and Taiwan databases | Regional food tables | `scripts/import/swiss.ts`, `tfda.ts`, `swiss-names.ts` | cut | Decided 2026-12-13: cut; USDA + Open Food Facts only. Removed in Wave 1 |
| Own CSV food tables | Import a CSV of foods | `scripts/import/csv.ts` | keep | Cheap escape hatch |
| External search | Search beyond the local catalogue | `/api/v1/foods/external-search` | keep | Fallback when local search misses |
| Recipes | Ingredients, servings, nutrition per portion | `/api/v1/recipes`, `nut/src/app/(app)/recipes` | keep | Needed |
| Recipe import from URL / pasted list | schema.org parsing | `/api/v1/recipes/import`, `nut/src/lib/import/recipe.ts` | keep | Saves typing |
| Food categories, duplicates | Categories; find duplicate foods | `/api/v1/foods/categories`, `/foods/[id]/duplicates` | keep | Housekeeping |

## 10. Targets, coaching maths and analytics (nutrition)

| Feature | What it does | Where | Call | Why |
|---|---|---|---|---|
| Targets | Energy, protein/fat in g/kg, carbs take the rest; macro presets | `nut/src/lib/targets.ts`, `docs/TARGETS.md`, `/api/v1/me/targets` | keep | Core, documented maths |
| Weekly check-in, adaptive expenditure | Real burn from intake and trend weight; moves targets halfway each week | `nut/src/lib/expenditure.ts`, `/api/v1/checkin` | keep | Best part of openNutrition |
| Pace in % of body weight, soft landing | Pace scales with weight; eases off near goal | `targets.ts` | keep | Part of the check-in |
| Training-day targets | More carbs on training days, same weekly total | `nut/src/lib/dayTargets.ts`, `training.ts` | rewrite | Now read straight from the gym schema, not over the openGym link |
| Your own week | Per-weekday targets, week balance | `nut/src/lib/weekBalance.ts` | keep | Refeeds etc. |
| Meal split | Share of the day's energy per meal | settings | cut | Decided 2026-12-13: cut. Removed in Wave 1 |
| What fits now | Three of your foods that fit what's left | analytics | keep | Small, useful |
| Vitamins and minerals report | Average vs reference by sex/age, sources, "not enough data" | `nut/src/lib/nutrients/dri.ts`, `/api/v1/analytics/nutrients`, `nut/src/app/(app)/nutrients` | keep | Data-honest micronutrient view |
| Good sources | Where to get more of a nutrient, your foods first | `/api/v1/analytics/sources` | keep | Small |
| Own vitamin targets | Replace a reference value | nutrients | keep | Small |
| Patterns | Plain-language patterns over 8 weeks | `nut/src/lib/patterns.ts`, `/api/v1/analytics/patterns` | cut | Decided 2026-12-13: cut in-app; leave to Claude via MCP. Removed in #71 |
| How your numbers are calculated | Every formula with your values | `nut/src/app/(app)/how` | keep | Transparency; cheap |
| Stats, rings, history charts | 1W/1M/3M/1Y charts | `/api/v1/analytics/history`, `/rings` | rewrite | In-app charts later (Phase 7) |
| This week so far | Energy balance since Monday | Today pill | keep | Small |

## 11. Lifting × food (the openGym ↔ openNutrition link)

Upstream connects the two apps over HTTP with pairing codes and scoped tokens. In ForkLift they are
one app and one database, so the link itself goes; the features built on it stay.

| Feature | What it does | Where | Call | Why |
|---|---|---|---|---|
| Pairing and summary API between the apps | Pairing codes, `on_…` tokens, `/integration/summary`, `/integration/opengym/*` | `nut/src/app/api/v1/integration/*`, `gym/lib/sister-nutrition.js`, `gym/api/sources/nutrition.ts` | cut | Same app now; replaced by read-only cross-schema views |
| Strength on this diet | Check-in puts top lifts' e1RM trend next to the energy maths | `nut/src/lib/training.ts`, check-in | rewrite | A headline feature; query the gym schema directly |
| Protein meals per day | Dots for meals ≥ 0.4 g/kg, post-training hint | Today | rewrite | Needs training times from the gym module |
| Training days timed + session cost | "Push today, usually ~17:00", rough kcal per session | `nut/src/lib/training.ts` | rewrite | Same |
| Nutrition on openGym's Home | Daily totals and fasting window on the gym side | `gym/lib/sister-nutrition.js` | rewrite | Becomes one Home screen |

## 12. Supplements

| Feature | What it does | Where | Call | Why |
|---|---|---|---|---|
| Supplements as records | Label ingredients, compound vs elemental amounts | `/api/v1/supplements`, `/compounds`, `nut/src/app/(app)/supplements` | keep | Decided 2026-12-13: keep; owner takes supplements and wants them tracked |
| Supplement stack and schedules | What you take, when; "Taken" button | `/api/v1/stack`, `/api/v1/intakes` | keep | Decided 2026-12-13: keep |
| NIH DSLD label database | US supplement labels, barcode lookup | `nut/seed/dsld`, `/api/v1/supplements/dsld`, `scripts/import/dsld.ts` | keep | Decided 2026-12-13: keep for now |

## 13. AI: coach, meal photos

| Feature | What it does | Where | Call | Why |
|---|---|---|---|---|
| AI coach (openGym) | Drafts routines, weekly reviews, chat, debriefs; Anthropic/OpenAI/Gemini/Ollama/Agent SDK | `gym/api/coach/`, `views/Coach*.jsx`, `lib/coach*.js`, `docs/AI_COACH.md` | cut | Decided 2026-12-13 (decision #3): Claude via MCP only. Its prompts in `api/coach/prompts` are worth reading when writing MCP tools |
| Coach cohort comparison | Compare with others on the instance | `gym/api/coach/cohort.js` | cut | Multi-user |
| AI meal photo | Ollama or OpenAI-compatible estimates a meal from a photo | `/api/v1/ai/analyze`, `docs/ai-ollama.md` | cut | Decided 2026-12-13: won't be used |
| Claude Code bridge for meal photos | Uses a Claude plan through Claude Code, no API key | `nut/scripts/claude-code-bridge.mjs`, `docs/CLAUDE_CODE.md` | cut | Goes with AI meal photos |
| Admin AI settings | Provider config UI | `/api/v1/admin/ai` | cut | Env config is enough. Deleted in #110 |

## 14. Health Connect and health data

| Feature | What it does | Where | Call | Why |
|---|---|---|---|---|
| Write workouts | Exercise sessions with active-energy estimate | `gym/…/HealthWrite.java`, `lib/health-sync.ts`, `lib/active-energy.ts` | rewrite | Into the merged plugin (PLAN Phase 6) |
| Write weight | gym writes weigh-ins | `HealthWrite.java` | cut | Decided 2026-12-13: no weight writes; openScale owns weight in Health Connect. Removed in Wave 1 |
| Write nutrition and hydration | Daily energy/macros/water | `nut/mobile/android/…/OnHealthPlugin.java` | rewrite | Into the merged plugin. The shell's `OnHealthPlugin.java` deleted in #110 (git history has it) |
| Read weight from other apps | Smart-scale weigh-ins | `gym/…/HealthRead.java`, `lib/health-read.ts` | rewrite | Becomes the general reader (changes token) |
| Read a scale over Bluetooth | Weight and body values straight from a QN scale (Renpho) | openScale's `QNHandler.kt`, `TrisaBodyAnalyzeLib.kt`; `scale/` in the Android app | rewrite | Saved with every value on the weigh-in, and openScale's history can be brought in (#540, PLAN decision 25). Health Connect may run beside it: a weigh-in counts once |
| Read heart rate per set | Matches watch HR samples to sets | `lib/heart-rate.ts` | keep | Pure matching logic; data via the new reader |
| Vitals: sleep, resting HR, HRV, steps | Read on the phone only, never synced | `lib/vitals.ts` | rewrite | We **do** want these synced (the opposite of upstream's choice). Raw records go to the server since #412; Stats still reads the phone |
| Read activities (other workouts) | Runs and rides from other apps | `lib/activities.ts`, `components/ActivitySheet.tsx` | keep | Shows the whole training load |
| Walks the watch noticed | Home suggests them, Add or No; an added one is an activity and counts as cardio | `lib/walks.ts`, `components/WalkCard.tsx`, `HealthWalk.java` | rewrite (done, #594) | [docs/design/WALKS.md](docs/design/WALKS.md). Upstream drops walks |
| Recovery tips on Home | From health data | `components/RecoveryHint.tsx` | rewrite | Decided 2026-12-13: later (Phase 8) |
| Recovery sessions (sauna etc.) | Log non-training recovery | `lib/recovery-sessions.js` | cut | Decided 2026-12-13: cut |
| Apple Health | iOS counterpart | `gym/frontend/ios/` | cut | Android only |

## 15. Sync, offline and auth

| Feature | What it does | Where | Call | Why |
|---|---|---|---|---|
| Offline-first local store | Zustand store in localStorage, mirrored to a file on the phone | `gym/frontend/src/store/useStore.ts`, `lib/mobile.ts` | rewrite | Keep the idea; data model splits per service and needs an outbox for nutrition/health |
| Document sync with per-field merge | Whole profile doc, revision, 409 → merge → retry | gone (was `lib/sync-merge.ts`, `gym/api/sync-stamps.js`) | rewrite | Decided 2026-12-13: move to per-record sync with an outbox, same as nutrition. Done with #502: edits are written down as they are made, and nothing merges two profiles field by field any more (docs/design/SYNC.md) |
| Queued writes with idempotency keys | Nutrition's offline queue, duplicates dropped | `nut/src/lib/client` | keep | The pattern for every module's outbox |
| Offline banner, connection states | Shows when working offline | `components/SyncBanner.tsx` | keep | Small |
| Phone-only mode (no server) | gym: local store; nutrition: embedded server on PGlite | `nut/local/`, `nut/mobile/…/OnServerPlugin.java` | cut | We always have the NAS; the outbox covers offline. PGlite-in-app is heavy. Nutrition's `local/` and the shell deleted in #110; the gym's "Use on this device" and the ForkLift Offline flavour went after 0.1.0 |
| Device pairing (one-time code / QR) | New device gets a long-lived session token | `gym/api/device-link.js`, `/api/pair/*`; `nut/api/v1/auth/device-code` | rewrite | Done in gym: the phone signs in with the password and gets a device token (`/api/login/device`, `api/sessions.ts`); codes and device links cut |
| Passkeys, password login | WebAuthn sign-in | `gym/api/passkeys-store.js`, `password.js`; `nut/api/v1/auth/passkey*` | cut | Decided 2026-12-13: no passkeys. One login: device tokens, plus a password for a browser. Nutrition's sign-in, register and passkeys deleted in #110 |
| OIDC sign-in | External identity provider | `gym/api/oidc/` | cut | Single user |
| Scoped API tokens | `ogt_` tokens with scopes, for scripts and MCP | `gym/api/tokens.ts`, `docs/API_TOKENS.md`; `nut/api/v1/me/tokens` | keep | MCP and automation need them. Nutrition's own tokens (`me/tokens`) deleted in #110; the gym's stay |
| OAuth server | Lets Claude/ChatGPT connect as a connector | `gym/api/oauth.ts`, `views/Connect.tsx`, `views/Assistants.tsx` | keep | Needed for the remote MCP connector (Phase 7) |
| Guest mode, accounts, delete account | Multiple profiles, guest, self-delete | `gym/api/server.js`, `components/DeleteAccount.jsx` | cut | Single user. Nutrition's accounts and delete went in #110 |
| Admin dashboard, invites, roles, audit log | Instance admin | `views/Admin*.jsx`, `/api/admin/*`; `nut/api/v1/admin/invites` | cut | Single user. Nutrition's admin and invites deleted in #110 |
| Rate limiting, net guard | Sign-in throttle, SSRF guard for outbound calls | `gym/api/rate-limit.ts`, `net-guard.ts` | keep | Cheap safety once anything is exposed through the tunnel |
| Sessions list | See and revoke sessions | `nut/api/v1/me/sessions`, `components/DevicesSheet.tsx` | keep | Revoke a lost phone |

## 16. MCP and Claude

| Feature | What it does | Where | Call | Why |
|---|---|---|---|---|
| MCP server, stdio + Streamable HTTP | Read tools over the gym data | `gym/mcp/src/index.js`, `http.js`, `docs/MCP_REMOTE.md` | rewrite | Keep the HTTP transport and scoped tokens; read from Postgres views instead of `DATA_DIR` |
| Read tools | `list_workouts`, `get_workout`, `list_routines`, `get_routine`, `get_week_plan`, `get_programme`, `preview_session`, `search_exercises`, `muscle_balance`, `get_bodyweight`, `get_measurements` | `gym/mcp/src/tools.js` | keep | Good starting set; add nutrition and health tools (PLAN Claude §1) |
| Write tools | `log_workout`, `create_routine`, `update_routine`, `delete_routine` | `gym/mcp/src/write-tools.js`, `routine-tools.js` | keep | Decided 2026-12-13: keep behind a write scope, off by default |
| Nutrition in MCP | none upstream (docs only) | — | rewrite | New: diary, targets, check-in, foods, describe-a-meal, writing recipes and foods, own names for foods in the app too (#576) |

## 17. Integrations

| Feature | What it does | Where | Call | Why |
|---|---|---|---|---|
| Webhooks (Home Assistant, n8n, ntfy) | Signed POST on workout finished / record / weigh-in | `gym/api/integrations/`, `docs/INTEGRATIONS.md`, `docs/HOME_ASSISTANT.md` | cut | Decided 2026-12-13: cut (security decision). Removed (security cleanup, item 8) |
| Strava | OAuth provider, runs and rides | `gym/api/integrations/providers/strava.js` | cut | Health Connect brings activities in. Removed (security cleanup, item 8) |
| Calendar feed (ICS) | Subscribe to your plan in a calendar app | `gym/api/integrations/calendar.js`, `docs/CALENDAR.md` | cut | Decided 2026-12-13: cut. Removed (security cleanup, item 8) |
| Garmin .fit export | Export a workout as a FIT file | `lib/fit-export.js` | cut | Health Connect covers export |
| WebDAV backup | Back up to a WebDAV folder | `lib/webdav.js`, `docs/WEBDAV_BACKUP.md` | cut | Nightly `pg_dump` on the NAS |
| Backup folder on the phone | Auto-backup JSON into a phone folder | `BackupFolderPlugin.java`, `lib/mobile.ts` | keep | Decided 2026-12-13: keep |
| Trainers, gym leads, gyms (staff) | Trainer dashboard, members, consent, budgets | `gym/api/trainers/`, `views/Trainer.jsx`, `docs/TRAINERS.md` | cut | Multi-user |
| Coach share link (nutrition) | Read-only link with 4 weeks of data, PDF | `/api/v1/share`, `nut/src/app/(public)/share` | cut | Decided 2026-12-13: cut; Claude via MCP replaces it. Removed in Wave 1 |

## 18. Import and export

| Feature | What it does | Where | Call | Why |
|---|---|---|---|---|
| Workout import from other apps | FitNotes, Strong, Hevy (CSV/API), Anneal, Liftosaur, StrongLifts, Fitbod, JEFIT | `lib/import-csv.js`, `lib/import-hevy.js`, `lib/import-apps.js`, `docs/DATA_IMPORTS.md` | cut | Decided 2026-12-13: cut, no importers (Hevy also cut by the security decision). The Hevy API import is removed (security cleanup, item 8); the file importers in #62 |
| Food import from other apps | MyFitnessPal, Cronometer, Lose It!, FatSecret, preview + undo | `nut/src/lib/import/`, `/api/v1/imports` | cut | Decided 2026-12-13: cut. Removed in #72; `recipe.ts` stays for recipe import. The `user_imports` table and its `import_id` columns dropped with #244 |
| Body-weight import (Apple Health export) | Weight history | `gym/lib/import-*` | cut | Health Connect + openScale history covers it. Removed in #62 |
| Export everything as JSON | Full backup per app | gym settings, `nut/api/v1/me/export` | rewrite | One export across all schemas. The food export (JSON, diary and supplements CSV) is in Settings → Food since #109 |
| CSV export | Workouts and body data as spreadsheet | `lib/export-csv.ts`, `components/CsvExportSheet.tsx` | keep | Cheap, handy |
| Import openGym's own backups | Restore from upstream JSON | `components/backup-restore.ts`, `lib/state-json.ts` | keep | Needed to migrate your upstream data in Phase 1–4 |

## 19. Phone app extras (Android)

| Feature | What it does | Where | Call | Why |
|---|---|---|---|---|
| Notifications: reminders | Rest timer, workout reminder, nutrition reminders (evening log, weigh-in, protein check, weekly summary), quiet hours | `gym/api/push-messages.ts`, `nut/api/v1/push`, settings | rewrite | Local Android notifications instead of Web Push from the server. Nutrition's Web Push deleted in #110 |
| Home-screen widget | Today's workout, log a set, weight block | `OpenGymWidgetProvider.java`, `WidgetBridgePlugin.java`, `lib/widgets.ts` | keep | Decided 2026-12-13: keep for now; revisit |
| Gym reminder (geofence) | Nudges you to start when you walk into a gym | `GymReminder*.java`, `views/GymReminder.jsx` | cut (done, #45) | Decided 2026-12-13: cut (no background location, security decision) |
| Gym check-in (membership card codes) | Show membership barcode/QR at the door | `views/CheckIn.tsx`, `lib/barcode.ts`, `lib/qr.ts` | keep | Decided 2026-12-13: keep for now; revisit |
| NFC stickers | Tap a sticker to start a workout / check in | `NfcTagsPlugin.java`, `lib/nfc.js` | cut (done, #45) | Gimmick for one user |
| Google Assistant / shortcuts | "Start my workout", "log my weight" | `lib/voice.ts`, `components/VoiceShortcuts.jsx` | cut | Low value |
| Self-update from inside the app | Checks GitHub releases | `lib/update.js` | rewrite | Cut at first, for Obtainium. Back with continuous deployment (#272): the app follows its server's version and installs by itself (docs/design/APP_UPDATES.md) |
| App icon variants, accent colour, text size | Personalisation | `AppIconPlugin.java`, `lib/accent.ts`, `TextScalePlugin.java`; `nut/src/lib/accent.ts` | cut | Pick one look. Gym: removed in #65 (one launcher icon, the logo green, text follows the phone's size); nutrition's accent picker and text size went in #71. The accent came back on 2026-12-16 as a short list in Settings, with the dark theme's background beside it (`src/packages/theme`) |
| Dark/light theme | System, dark, light | both | keep | Expected |
| Edge swipe back, page stack | Navigation feel | `lib/edge-swipe-back.ts`; `nut/docs/architecture.md` | keep | Android back gesture must work properly |
| Animation packs / APK sizes | Bigger exercise media per APK variant | `lib/anim-packs.js`, `lib/apk-variant.js` | cut | Licence and size; 180 px or nothing. Removed in #66 (the packs, the quality setting, the Play asset-delivery dependency and the APK size names) |
| Network log | Debug view of API calls | `views/NetworkLog.tsx`, `lib/net-log.ts` | keep | Useful while building sync |

## 20. Watches

| Feature | What it does | Where | Call | Why |
|---|---|---|---|---|
| Wear OS app | Log sets, rest timer on the watch | `gym/frontend/android/wear`, `docs/WEAR_OS.md`, `lib/watch-sync.js` | cut | Decided 2026-12-13: cut (all watches, security decision) |
| Apple Watch | | `gym/frontend/ios/` | cut | Android only |
| Garmin Connect IQ | | `gym/frontend/garmin/`, `docs/GARMIN.md` | cut | Not in the plan |
| Zepp OS | | `gym/watch-zepp/`, `docs/ZEPP_OS.md` | cut | Not in the plan |
| Watch relay API | Server relays watch events | `gym/api/watch-relay.js`, `/api/watch/*` | cut | Only for the cut watches |

## 21. App shell, onboarding, chrome

| Feature | What it does | Where | Call | Why |
|---|---|---|---|---|
| Modules (switch areas on/off) | Hide whole feature areas | `lib/modules.ts`, `docs/MODULES.md` | cut | Single user: don't build what you don't want. Removed in #67: every area is on; `lib/modules.ts` keeps only what a build lacks (Offline: Integrations) |
| i18n | 26 languages (gym), 9 (nutrition) | `gym/frontend/src/locales/`, `nut/src/…` | rewrite | Decided 2026-12-13: English only. Landed with #215: no packs, `t('…')` shows the string it is given and `frontend/scripts/source-strings.mjs` lists them all |
| Units | kg/lb, cm/in, kcal/kJ, metric/imperial | `lib/units.ts`; nutrition settings | keep | Needed whichever you use. Food: kcal/kJ and metric/imperial in Settings → Food (#109) |
| Tour, tutorials, What's new, getting-started card | Onboarding | `components/Tour.jsx`, `components/WhatsNew.jsx`; `nut/(onboard)/welcome` | cut | Single user. Gym tour, tutorials and What's new removed in #64; nutrition's welcome goes with Wave 3. Nutrition's welcome deleted with its app in #110 |
| Demo mode / demo seed | Example data | `lib/demo.ts`, `lib/demoSeed.ts`; `nut/scripts/demo.ts` | keep | Decided 2026-12-13: keep, for development only. Nutrition's `scripts/demo.ts` went with its app in #110 |
| Seasonal themes, advent calendar | Halloween, Christmas | `lib/seasonal.js`, `lib/advent.js` | cut | Fluff. Removed in #59 with `lib/prizes.js`, the Christmas app icon and the snow globe; the Halloween app icon, the pumpkin, gift and Santa-hat glyphs and the last seasonal comments went in #65 |
| Bug report, sponsor links, sister-apps card | Community chrome | `lib/bug-report.js`, `components/SisterApps.jsx` | cut | Not ours. Bug report and the openRunning line removed in #64 (our own came back as problem reports, #271); `SisterApps.jsx` stays as the ForkLift Nutrition link |
| Settings search | Search all settings | `views/settings-pages.ts` | cut | Fewer settings, no need. Removed in #64 |

## 22. Deployment and project infrastructure

| Feature | What it does | Where | Call | Why |
|---|---|---|---|---|
| Docker compose (api + web; app + Postgres) | Self-hosting | `gym/docker-compose.yml`, `nut/docker-compose.yml` | rewrite | One `deploy/docker-compose.yml` with gateway (PLAN) |
| nginx web image | Serves SPA, proxies `/api` | `gym/web/` | rewrite | Becomes `services/gateway` |
| OpenAPI spec + route test | Every route documented and checked | `gym/api/openapi.yaml`, `openapi-routes.test.js` | keep | Good practice for each service |
| Drizzle migrations | Versioned schema | `nut/drizzle/` | keep | PLAN: migrations only |
| Helm, Kubernetes, Nix, Cloudflare Worker, Mac/Tailscale guides | Other deployments | `gym/helm`, `gym/kubernetes`, `gym/contrib`, `gym/cloudflare`, docs | cut | One NAS, docker compose |
| Websites | opengym.ch, opennutrition.ch | `gym/website`, `nut/website` | cut | Not ours |
| fastlane, app-store docs, iOS builds | Store releases | `gym/fastlane`, `docs/APP_STORES.md` | cut | GitHub Releases + Obtainium; APP_STORES.md removed in #74 |
| Release scripts (APK signing) | Build and sign the APK | `gym/scripts/`, `docs/MOBILE.md` | rewrite | Done in #74: `scripts/release-apk.sh`, the `apk` job in `release.yml` |
| Bench, e2e tap-count tests | Performance and Playwright tests | `nut/bench`, `nut/e2e` | keep | Decided 2026-12-13: port the e2e tap-count tests |

---

## Open questions

All answered (2026-12-13).

**How you train**
1. Workout screen layout: one layout, the list.
2. Circuits/AMRAP/EMOM, bands, tempo, calisthenics ladders: keep all; **revisit after real use**.
3. Spoken cues: cut.
4. Form videos per set: cut.
5. Starter plans: cut (own routines and splits). Routine folders, favourites and backups: keep.
6. More than one gym (auto-switch by location): cut (no background location).
7. Recovery sessions: cut.

**How you eat**
8. Plan ahead + shopping list: keep. "Plan it for me": via Claude/MCP, not in-app.
9. Fasting timer, meal split, calendar rings: cut.
10. Supplements: keep, with the DSLD label database for now.
11. Allergens: cut.
12. Food databases: USDA + Open Food Facts, and since #254 the Canadian Nutrient File.
13. ~~AI meal photos / label scanner~~ Decided: cut; the label scanner is back without AI (#223).
14. Patterns: leave to Claude via MCP.

**Body and health**
15. Progress photos: cut.
16. Weigh-in prompt before workouts: cut (openScale feeds weight).
17. Write weigh-ins to Health Connect: no; openScale handles weight.
18. Recovery tips on Home: later (Phase 8).

**Motivation**
19. Streaks, challenges, trophies, recaps, Wrapped: cut; Claude writes recaps. Charts and progress views stay.
20. Journal: MCP tool only.
21. Gym and nutrition day notes: merged into one.

**Sync and auth**
22. Gym data sync: per-record sync with an outbox, same as nutrition.
23. Passkeys: cut. Device tokens, plus a password for a browser.
24. MCP write tools: keep, behind a write scope that is off by default.

**Integrations and extras**
25. Webhooks: cut.
26. Calendar feed: cut.
27. Phone backup folder: keep.
28. Home-screen widget, membership-card check-in: keep for now, **revisit**. Gym reminder (geofence): cut.
29. Wear OS watch: cut.
30. Importing history from other apps: cut (workouts and food).
31. Human coach share link: cut.

**Project**
32. ~~Exercise media~~ Decided: cut. Media on your own custom exercises: cut.
33. UI language: English only, strings kept in a catalogue.
34. Demo seed: keep, for development only.
35. e2e tap-count tests: port them.
