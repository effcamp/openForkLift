# Fatigue model v2: sets-based, per-muscle half-life

## Problem (observed on real history: 1707 workouts, ~daily Jefit splits)

`fatigueOf()` in `src/apps/client/lib/recovery.ts` reports near-permanent whole-body
`fatigued` for high-frequency split training. Computed on one real
profile (23 sessions / 30d): quadriceps/calves/hamstring
`1.000`, chest `0.666` and triceps `0.612` even though upper body was last hit
1.9 days ago and legs 1.2 days ago. A rotating upper/lower split can never show
green.

## Root causes in the current model

1. **Tonnage stimulus overweights heavy compounds.** `setTonnage()` scores
   `load x reps x (load/1RM)^1.5`, so a `250x7` leg press counts ~50x a `5x12`
   fly. Hypertrophy dose-response tracks **hard sets near failure**, not tonnage
   (Schoenfeld et al.; review https://pmc.ncbi.nlm.nih.gov/articles/PMC8884877).
2. **One half-life (36h) for every muscle.** 10RM reproducibility data shows
   lower body recovers slower than upper: at 24h squat −12.6% vs bench −9.2%,
   at 36h −6.6% vs −3.0%, full recovery by 48-72h
   (https://pmc.ncbi.nlm.nih.gov/articles/PMC6719818). A single 36h constant
   keeps small upper-body muscles red too long.
3. **Saturation `1-exp(-v)` compresses the top.** Daily training drives raw
   stimulus to 5-13, everything above ~3 maps to >0.95. "Legs yesterday" and
   "chest 2 days ago, light dumbbells" become indistinguishable.
4. **Downward-only reference never adapts up** (`recovery.ts`, `estimateSetRir`). A
   trained lifter (repeated-bout effect: faster recovery, strength back in
   ~3d vs −40% in untrained) scores ever-more fatigue at constant training.
   MPS in trained lifters is lower and shorter (peak ~5h, tail 24-48h; Damas /
   Phillips: https://pmc.ncbi.nlm.nih.gov/articles/PMC5023708,
   https://pmc.ncbi.nlm.nih.gov/articles/PMC5401959).

Framework notes: Banister 1975 fitness-fatigue (`performance = fitness - fatigue`,
different time constants; https://www.trainingpeaks.com/learn/articles/the-science-of-the-performance-manager)
justifies per-muscle + systemic components. ACWR (acute 7d / chronic 28d, sweet
spot 0.8-1.3; https://pmc.ncbi.nlm.nih.gov/articles/PMC8138569) is used here
only as a preparedness normalisation idea, not an injury predictor — the latter
claim is disputed (https://www.globalperformanceinsights.com/post/has-the-acute-chronic-workload-ratio-been-debunked).

## Proposed change (this PR: phase 1, monotonicity-preserving)

- **Stimulus in effective hard sets**, not tonnage:
  `stimulus_m = min(cappedSets_m, 12) / 8`. One full session (~8 hard sets on a
  muscle, the per-session growth plateau per Weightology/RP Strength) = 1.0 raw
  unit. Secondary movers count 0.4 (existing `musclesOf` weights). Warm-ups
  still count (mechanical work), rest-pause clusters don't (already covered by
  the row total), drop-set drops count as extra sets. Cardio rows scale by duration
  (30 minutes retains the former one-row stimulus as a continuity anchor) and imported
  RPE adjusts intensity; timed holds remain one set. This is a coarse fatigue-map
  proxy, not a validated conversion between cardio minutes and lifting sets.
- **Session-local relative intensity per set**: `(load/entryBest)^1.5`, unit-free
  (kg/lb histories score identically), zero-load sets count full (assume hard when
  unknown). Ramp-up rows therefore cost a fraction of a set instead of a full one.
  Absolute loads across sessions are intentionally invisible (no RIR data — a lighter
  session may still be the harder one); cross-session load sensitivity belongs to
  the chronic denominator (phase 2).
- **Per-muscle half-life**: arms/deltoids/forearm 24h, chest/upper-back/traps
  30h, glutes/quads/hams/adductors/calves/lower-back 48h, core/small 24h.
  Calibrated so 8 hard sets on legs -> F0 ~0.63 (fatigued), ready in ~4d;
  5 sets chest -> F0 ~0.46, ready in ~2d (matches the 10RM 48-72h recovery).
- **Keep** `1-exp(-v)` scale and `0.25/0.5` thresholds (`recovery-view.ts`), so
  no UI/locale changes. Keep chronological accumulation, 30-day scan bound,
  future-date clamp, deleted-snapshot handling, and `strengthOf()` untouched.
- **Preserved invariants** (checked by `scripts/fatigue-monotonic-probe.mjs`):
  rest never increases fatigue; deleting a workout never increases fatigue;
  out-of-scan imports are irrelevant. Stimuli stay non-negative and causal, so
  the probe passes unchanged.
- **Deliberately deferred to phase 2**: chronic-load (EWMA28) normalisation for
  the repeated-bout effect. Any history-derived denominator breaks the
  deletion-monotonicity invariant (deleting an old session lowers the chronic
  base and inflates later scores), which needs maintainer discussion first.

## Calibration on the reporter's data

Measured on `state-ygurXGuvcyWHwpO9.json` (1707 workouts, 23/30d, upper/lower
Jefit rotation; upper last hit 1.9d ago, legs 1.2d ago), `fatigueOf(workouts, now)`:

| Muscle | Before | After | State after |
|---|---|---|---|
| quadriceps / hamstring / calves / gluteal | 1.000 / 1.000 / 1.000 / 0.951 | 0.559 / 0.542 / 0.619 / 0.660 | fatigued (heavy legs yesterday — correct) |
| adductors | 0.982 | 0.471 | recovering |
| chest | 0.666 | 0.251 | recovering (borderline ready) |
| deltoids / upper-back / triceps / biceps | 0.764 / 0.571 / 0.612 / 0.494 | 0.171 / 0.158 / 0.125 / 0.083 | ready |
| abs / serratus / hip-flexors / tibialis | ~0 | 0.000 | ready (untrained lately) |

The split now diverges: legs red after leg day, upper green — the complaint is
fixed while 3x/week full-body demo histories barely move.

## Phase 2 (this change): RIR quality + acute:chronic gain

Two orthogonal multipliers on top of the phase-1 sets, both causal and bounded:

- **RIR weight per set** (`rirWeightFor`, `estimateSetRir`): logged `rir`/`rpe`
  (via `effort.ts`, `HARD_RIR = 3`) always wins; otherwise RIR is estimated by
  Epley inverse against the exercise's 90-day rolling best anchor
  (`30*(anchor/w-1)-r`, clamped 0..10, null above `REP_CAP = 12`, for
  load-less rows, or assisted work). The anchor itself is RIR-calibrated: each
  session's best runs on effective reps (done plus logged RIR, a set taken to
  failure adding nothing), so a rated set reads its own rating back and an
  unrated twin of it reads the same. Weight is 1.0 at RIR <= 3, linear down to
  the 0.3 floor at RIR >= 6. Loads canonicalise to kg through the
  set -> target -> entry -> workout -> opts chain, so mixed-unit imports anchor
  correctly (176 lb anchors like 80 kg). A ramp-up row therefore costs a
  fraction of a set; a deload week of half-weight work reads RIR 10 instead of
  8 phantom hard sets (the case session-local intensity could never see).
- **Acute:chronic gain per session and muscle**: `clamp((acute7+4)/(chronicW+4),
  0.5, 2)` with a prior of 4 sets/week (repeated-bout effect as arithmetic: a muscle
  that is new in the log scores amplified, a maintained one ~1.0 reproduces phase 1).
  `chronicW` is the weekly average over the weeks the log covers, see
  [A short log](#a-short-log).
  Maintenance preserves the phase-1 calibration by construction.

**Contract change (deliberate, probe updated):** anchors and gains are
history-dependent, so deleting a mid-history workout may re-score later sessions
(removing a PR lowers their anchors). What still holds, and is now probed:
rest never increases fatigue, out-of-pool imports stay irrelevant (unless one makes
a young log cover more weeks, see below), and deleting
the *chronologically latest* session never increases anything. A subtle
correctness point the probe caught twice during development: the info pool must
span scan + anchor window (120d), otherwise sessions age out of anchors as `now`
advances and rest would raise fatigue; and "latest" means max timestamp, not
array order.

Measured on the same state: gluteal 0.533 fatigued, hamstring/quads/calves
0.31-0.46 recovering (heavy legs 1.2d ago - pyramid ramp sets now correctly
discounted), chest 0.156 ready (upper 1.9d ago). Phase 1 read 0.54-0.66/0.251
on the same day; the direction is the same, the magnitudes now respect quality.

## A short log

`chronicW` used to be the sets of the last 28 days divided by 4, always. Somebody who began to
log less than four weeks ago has weeks without data, and those counted as weeks without
training: every session of the first weeks got a gain near 2 and counted double. Weeks before
the first workout are unknown, not zero, so the sum is now divided by the weeks there is a log
for (`chronicWeeks`):

`weeks = clamp(ceil((session time - first workout) / 7 days), 1, 4)`

- **Neutral at the start.** The only session of a log, and all of its first week, has a gain
  of 1. This replaces the "novice" reading, where a first session scored amplified because the
  lifter was taken to be unadapted. The log can't tell a beginner from somebody who has trained
  for years and just began to log, and the second is told to rest for days they don't need.
- **Counted from the first workout of the log, not per muscle.** A muscle that is new in a log
  that covers the weeks before was really not trained in them, and keeps its higher gain.
- **Weeks begun, not elapsed.** The sum has the sessions at both ends of the span. With one leg
  day a week, the second comes just over 7 days after the first: two sessions over 1.0 weeks
  would read as a deload (gain 0.6), over two begun weeks it is the constant training it is
  (gain 1). Over plans of one to three days a week the gain of weeks 2 to 4 is then within about
  0.25 of the one the same plan settles on, where it used to be up to 0.9 too high.
- **Four weeks of log or more: as before.** A session in the fourth week of the log or later
  scores exactly what it did. Sessions from the first three weeks keep their own shorter average
  for the 30 days they are scanned, by then with next to nothing left of them.
- **What starts the log**: the earliest workout with a stimulus for any muscle, logged here or
  imported. One without a completed set, or whose exercises load no known muscle, does not;
  nor does an activity (it has no part in the gain at all).
- **The whole log is searched, not the 120-day pool.** Otherwise, after a long break, the first
  workout would leave the pool and the log would seem to begin with the comeback.
- **Rest still never raises fatigue.** The weeks hang on the session's time, not on `now`: were
  they counted up to today, the average would fall and the gain rise while resting. Deleting the
  latest workout leaves the start of the log where it was. An import older than everything logged
  can now raise the gain of the first three weeks' sessions, because it says that the weeks before
  them were logged.

Example, 6 hard sets of squats every 3.5 days: right after the second leg day of a new log, the
quadriceps are ready in 3.5 days (5.5 before). With months of log it stays at 4.4. Once a week, the
second leg day asks for 3.0 days (4.1 before), the same as after months.

## Follow-up: estimated effort in the Stats Effort card

`EffortCard` only rendered on logged ratings, so import histories saw nothing.
It now falls back to estimates with the same precedence fatigue uses (logged >
Epley-inverse vs 90-day anchor > nothing), sharing `anchorsByWorkout` /
`resolveSetRir` from `recovery.ts` (no import cycle: the view wires both,
`effort.ts` takes an injected resolver defaulting to logged-only, so default-path
numbers are byte-identical). Well-rated windows (`rated >= MIN_RATED`) keep
logged numbers; the badge `· estimated` plus the `{rated} · {estimated} of
{sets}` denominator keep estimates labeled. Measured on the reporter's history (30d):
358 estimated of 407 sets, avg RIR ~5.3, 37% hard — the Jefit pyramids read
exactly as trained: heavy top sets plus light ramp volume.

- `src/apps/client/lib/recovery.ts` — phase 1: sets stimulus + per-muscle HL; phase 2:
  RIR weighting, 90-day anchors (kg-canonical), acute:chronic gain, 120d info pool.
- `src/apps/client/lib/recovery.test.js`, `recovery-view.test.js`,
  `views/Stats.recovery.test.jsx` — re-pinned expectations (same
  structure, sets-based numbers) + RIR/deload/deletion-contract tests.
- `src/apps/client/scripts/fatigue-monotonic-probe.mjs` — latest-session (max timestamp)
  deletion contract (mid-history rescoring is intended, not a violation).

## The daily check-in (#550)

The model knows the training and nothing of the person. The daily check-in (`lib/daily-form.ts`) asks one thing about the
muscles, *Sore*, *Meh* or *Fresh*, and after the first two optionally where. `lib/recovery-check-in.ts` counts that answer on top
of `fatigueOf()`, which stays as it is. It is a nudge, never the truth: how sore somebody feels follows how much a muscle
has recovered only loosely, and it is one tap.

**It moves the hours of rest behind the number, not the number.** What is left halves with every half-life of rest, so
taking away or giving `s` hours is `v * 2^(s / halfLife)`. Each muscle keeps its own pace, and one with nothing left stays at
nothing.

| Answer | Muscles | Rest, at the moment of the answer |
|---|---|---|
| Sore, with places | the ones picked | 24 h less |
| Meh, with places | the ones picked | 12 h less |
| Fresh | all | 12 h more |
| Sore or Meh without a place, or no answer | none | as it was |

**`s` wears off evenly over 24 hours.** Why these numbers:

- *A day less* is what Sore says when it surprises the model: "this is still what I'd expect of yesterday". It is also the most that
  can be right about an answer that is asked again the next morning. Meh is half of that.
- *Fresh* is about the whole body at once, so it says less about each muscle: half as much as Sore. It has to stay
  under 24 h: while `s` wears off, rest counts `1 - s/24` as fast, and at 24 h more the number would stand still, beyond it
  rise. With 12 h it goes on falling at half speed. After Sore it falls at double speed. So **rest still never raises
  fatigue**, also not at the end of the day, where the number is the training's again without a step.

What comes of it:

| Without the check-in | Sore | Meh | Fresh |
|---|---|---|---|
| biceps 20 %, ready | 36 %, ready in 8 h | 27 %, ready in 2 h | 15 %, ready |
| biceps 30 %, ready in 7 h | 49 %, ready in 16 h | 40 %, ready in 13 h | 22 %, ready |
| quads 30 %, ready in 15 h | 40 %, ready in 19 h | 35 %, ready in 18 h | 26 %, ready in 6 h |
| quads 40 %, ready in 40 h | 49 %, ready in 40 h | 46 %, ready in 40 h | 35 %, ready in 40 h |

- **Bounded.** Sore keeps a muscle from *ready* for at most 12 hours, Meh for at most 8. One that is more than a day from ready
  gets another number for the day, and is ready when it was going to be.
- **Never "fatigued" by itself.** Sore brings a muscle up to 49 % at most (`SORE_CEILING`); one that the training has above that
  stays at the training's number.
- **A muscle not trained lately is not made tired.** Under 1 % nothing is counted, and a few percent stay a few percent.
- **A muscle that was not picked is unknown, not fine.** Nothing changes for it.
- **It ends with the next training of that muscle**, in the gym or outside it, also with a workout that was going on when it was
  given: the answer was about before.
- **The last answer counts**, and it counts from the moment the muscles were answered (`freshAt`), so changing another answer or a
  place in the evening doesn't start it again. One stamped in the future (a wrong clock) is passed over. One day's *Sore* and the next day's *Sore* don't add up.

"Ready again" is worked out with the nudge wearing off on the way (`fatigueRecoveryMs`). Where the estimate is shown
(Stats, the muscle map), it says that the check-in is counted.

**Only what is shown counts it.** The recovery tip on Home and the session builder go by the training alone: they give advice,
and the check-in is there to record a day, not to talk somebody into or out of a workout.

Tests: `lib/recovery-check-in.test.js`.
