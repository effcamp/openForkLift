# Short on time

A quick version of a planned workout, for a day or a week with little time (issue #476, with the research
behind it). For how heavy instead of how long: [EASY_SESSION](EASY_SESSION.md). The rule is `src/packages/core/short-session.ts`, the sheet `src/apps/client/sheets/ShortWorkout.tsx`.

## How it is made

1. Cardio goes: the walks at the start and end. Lifts keep their own warm-up sets.
2. **Main lifts**: one top set at the planned weight, never lighter, stopping with 1 or 2 reps left. No failure mark,
   drops or rest-pause on it, whatever the plan says, and no back-off sets.
3. **Accessories**: one set, to failure. Not for stretches, carries, or a routine kept out of progression.
4. Still longer than the minutes picked: accessories go, the last one first, as long as a leg, a push and a pull
   exercise stay where the routine has them (a compound lift before an isolation one). Main lifts never go by
   themselves; the sheet says how long it takes and leaves it to you.

A **main lift** is what *Type of lift* says in the exercise's settings. Left on default it is a compound lift with a bar on
you or over you: squats, deadlifts, lunges, presses, Olympic lifts. That is narrower than the default for rest
times, which also takes a pull-up or a machine press.

Circuits, AMRAPs, EMOMs and intervals stay as planned or go as a whole. How long it all takes is the one estimate
of the app (`time-left.ts`).

## Where it is offered

- Before a workout: the + on Lift, the start sheet (Home's *Choose a different workout*) and the preview. Not on Home
  itself (#627). Picking it switches it on for the next
  workouts too (`shortMin` in the profile): Start then opens this sheet, until *Do the full workout* switches it off.
- During one: the workout's ⋯ menu, for the sets not done yet. That does not switch it on for the next one.

## What it does to the stats

The workout is saved with `short`, the minutes picked. It is an ordinary workout of its routine for the rotation, the
week, records and the estimated 1RM. Beyond that it can help, never hurt:

- **Progression** ([PROGRESSION_RULES.md](PROGRESSION_RULES.md#a-workout-short-on-time)): only an exercise done in full
  counts, and never as a miss.
- **"Last time"** (`history.ts` `lastEntryFor`) passes over what was cut or missed, so the next rows open from the
  last full session. Cardio and carries have no aim to say when they were done in full, so they are always passed over.
- **The deload suggestion** leaves short workouts out of both fortnights it compares.
- **Leftovers**: what a short workout left out is never offered at the next one, also with
  *Offer unfinished exercises* on (Settings, Workout; off by default, #483).
