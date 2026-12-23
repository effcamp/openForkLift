# Workout view

The active workout screen (`src/apps/client/views/Workout.tsx`) is one list: every exercise stacked
under a pinned header, a superset as one unit. openGym's cards, compact and focus layouts are gone
(FEATURES.md, decided 2026-12-13); a profile may still hold `workoutView`, which nothing reads.

## Folding (#241, #340)

Each unit folds to its header and one line per exercise with the sets done so far.

- In a running workout the **current** unit starts open and the others folded. Ticking the last set of
  the current unit folds it and moves the marker to the next unfinished one, which opens.
- The arrow in a unit's header folds or opens it, the current one included, without moving the marker.
  A tap on a folded line or on its chip at the top opens it too. ⋯ → **Open all exercises** /
  **Collapse the other exercises** does them all.
- What was opened or folded by hand is the screen's own memory, kept by the unit's exercises so it
  follows a move. It is forgotten when that unit becomes current, and when the screen is left.
- A saved workout being edited and a past one being logged start with everything open, and ticking never
  moves the marker there.

There is no setting for it; `collapseCompleted` in an older profile is not read.

`components/WorkoutScrollAnchor.tsx` holds the page still while units fold. The next unit is brought up only
when it would stand under the header or low on the screen (`revealCur`), judged by where it will stand, as
the rows slide to their places (`lib/use-list-reorder.ts`).

## Skipping (#475)

⋯ → **Skip** takes an exercise off for today in one tap, with an Undo (`screen/skip-exercise.ts`). It stays in
the list as one greyed line, and a tap on it brings it back with its sets as they were. The marker moves on as
after a last set; in a superset the others carry on. A circuit whose clock runs is ended first. Nothing that asks for the next set, the live
notification among it, sees its open sets (`packages/core/cut-sets.ts`). What it means for progression:
[PROGRESSION_RULES.md](PROGRESSION_RULES.md#sets-cut-for-time).

## Supersets while you train (#568)

Two lines at the top level of an exercise's ⋯ menu, and no other way to do it (`screen/supersets.ts`, rules in
`packages/core/live-supersets.ts`):

- **Superset with…** lists every other exercise and superset that still has open sets. Picking one moves this
  exercise there, behind the others, and links it. It works for a member of another superset too.
- **Take out of superset**, for each member. The others stay together: the first one leaves in front of them, any
  other behind. With one left there is no superset any more.

What was logged stays with its exercise, and so does a running rest. The one that joins takes the superset's name,
rest and clock; the one that leaves drops them, so a routine saved from the workout has it apart too. The routine it
was started from doesn't change.

A superset may be in the middle of a round. The members before the marker have done the round and the others owe it, so
one that joins goes last and owes it too. With the marker on the exercise that joins or leaves, the marker goes to
whoever is next in the superset: the one after the set ticked last. `ahead` on an entry is how many sets it had
done more than the others rounds, so that a round's first set still ends the rest before it (`opensRound`).

Not while a timed set runs, as it writes by index, nor while a superset's clock runs, and never for a superset whose
clock has run: who is in it is fixed from the start. In a saved workout being edited every exercise can be picked, done or not, and the marker stays put.

## Moving exercises (#573)

*Move up*, *Move down* and the drag change today's order, never the routine's. What points at an exercise goes along:

- **Its place in the routine.** `place` on a running workout's entry says which exercise of the routine `rid` it is: the
  `nth` `of` those with that `id`. A swap keeps it, and one added today has `null`. *Update routine*, *Keep these warm-ups* and
  whatever else reads or writes the routine's own slot find it with `routineSlotIndex` (`packages/core/routines.ts`),
  never by the order or the first of that id. When the routine
  was edited meanwhile and has more or fewer of that exercise, none is written to. An entry without `place` is from a workout started before there was one, and
  goes by the order. The saved workout doesn't have it.
- **A superset's clock** knows its exercises by their index. Whatever changes indexes calls `follow` (`store/useCircuit.ts`), as
  a move, an added, removed or swapped-in exercise does, so moving stays possible while it runs. An exercise of
  the running clock itself can't be skipped, swapped or removed until it has ended. One that ran out and still asks for its last
  reps ends without them when an exercise of it goes (`endAsking`).
- **A timed set** writes by index too, and nothing moves until it is done.

## The exercise card

One exercise's card is `views/workout/ExerciseBlock.tsx`, which only puts its parts in order:

| Part | File |
|---|---|
| what the parts share about the exercise, worked out once | `block.ts` |
| name, badges and the plan line | `ExerciseHead.tsx`, `PlanLine.tsx` |
| notes, last time, what the progression says | `ExerciseNotes.tsx`, `ReferenceLine.tsx`, `ProgressionLines.tsx`, `LadderNext.tsx` |
| the rows: the list, one row, its fields, drops and bursts, the swipe | `SetList.tsx`, `SetRows.tsx`, `SetCells.tsx`, `SetExtras.tsx`, `SwipeSet.tsx` |
| which fields a row has (weight, reps, time, distance…) | `columns.ts` |
| the two ⋯ menus | `exercise-menu.ts`, `set-menu.tsx` |
| every change to a set | `edits.ts` |

A new field goes in `columns.ts`, a new way to change a set in `edits.ts`, and a new menu line in the menu
files; none of them needs the others.

## Left and right on one row (#390)

A per-side exercise logged in reps is one row a set: the numbers are each side's ("Reps / side") and the
tick takes both, as the sides are done back to back. The set still stores `sides: { L, R }`. The exercise
shows an L and an R row, each with its tick, when (`sidesApart` in `packages/core/workout-model.ts`):

- the sides have different numbers, or only one of them is ticked;
- the exercise has a break of its own between its sides, which the first side's tick starts;
- **Log left and right separately** is on in its ⋯ menu. That choice is the screen's own memory.

A per-side hold keeps two rows, since its timer runs a side at a time.

## The screen around the cards

`views/Workout.tsx` shows `views/workout/screen/StartChooser.tsx` without a workout and `ActiveWorkout.tsx` with
one. `ActiveWorkout` calls one hook per job and draws one component per part; everything is in
`views/workout/screen/`:

| Part | File |
|---|---|
| what the parts share about the workout, worked out once per render | `session.ts` |
| what the screen remembers between ticks | `flow.ts` |
| ticking a set, and the question about a mistyped one | `tick.ts` |
| what a tick leads to: the rest, the next exercise | `after-tick.ts` |
| timed holds, also the ones that start themselves | `holds.ts` |
| other changes to an exercise: a typed number, a set more | `entry-edits.ts`, `rows.ts` (remove, undo, copy) |
| putting an exercise in a superset, and taking it out | `supersets.ts` |
| moving the marker and the exercises | `moves.ts` |
| folding, scrolling, hardware keys, the lock screen's buttons, the swipe hint, "training now" | `use-*.ts` |
| the header, its timeline, the notices, one exercise or superset, the end | `WorkoutHeader.tsx`, `Timeline.tsx`, `SessionNotices.tsx`, `UnitCard.tsx`, `SessionEnd.tsx` |
| the header's ⋯ menu, and the gym | `session-menu.ts`, `gym.ts` |
| an exercise's rest and progression settings, and keeping them in the routine | `entry-settings.ts`, `keep-in-routine.ts` |
| adding, removing, discarding, ticking everything | `add-exercise.ts`, `remove-exercise.tsx`, `finish.ts` |

What a button does reads the workout as it is now (`live.ts`), never a render's copy, so a timer or the lock
screen can call it at any moment.

## Time left

The header's bar is a video player's timeline (issue #478): time so far, minutes left, finish time. All of
it comes from one estimate, `packages/core/time-left.ts`, which the session builder uses too. The app calls
it through `lib/time-left.ts`, which adds the length of groups that run on the clock.

- It walks the open sets in the order the screen does and adds up what each takes from tick to tick. That is
  the median of the exercise's last 5 sessions (`paceOf`), else the plan: 4 s a rep and at least 35 s a set,
  plus the rest `rest-in-unit.ts` gives, the same one the rest timer starts. Holds, cardio and clocks always go by
  their own length. Moving to another exercise is your usual gap, else 90 s.
- From the third pace it can read today, the estimate leans towards how today is going, by 30% down or 40% up at most.
- Over time, it stands at what the open sets need, so the finish moves. The finish shown stays until it is
  2 minutes off or the sets change (`timelineOf`).
- It is one line at any size. Too narrow, the minutes left go and the finish stays; beside the name, the word
  "sets" goes first and then the volume.

## Controls

Settings → Fine-tuning (`S.wc`) decides whether Move / Swap / Remove, the drop and burst
shortcuts and the +/- steppers show inline. By default they are in each exercise's ⋯ menu.
