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

## Controls

Settings → Fine-tuning (`S.wc`) decides whether Move / Swap / Remove, the pair buttons, the drop and burst
shortcuts and the +/- steppers show inline. By default they are in each exercise's ⋯ menu.
