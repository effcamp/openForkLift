# Easy session

A planned workout made easier for today (issue #549): for a day when the heavy set at the end of the warm-ups is what
keeps you from starting. The rule is `src/packages/core/easy-session.ts`, the sheet `src/apps/client/sheets/EasyWorkout.tsx`.
It is the sister of [SHORT_ON_TIME](SHORT_ON_TIME.md): easy decides how heavy, short how long.

## How it is made

- **The weights start from** the lighter of today's plan and the same set last time (on an assistance machine, the one with
  more help). So a planned step up is never in an easy session, and a planned deload stays. "Last time" is the one on the
  exercise's card: easy workouts and others that are left out there don't count. The first time, it is the plan.
- **A lift with a top set and lighter ones**: the lighter sets at that weight, warm-ups as planned. The top set stays on the
  screen as *optional today*, as heavy as planned. *Do it* puts it back, and the lighter sets still open as planned too.
- **Every other lift**: 10% lighter than that, on a weight you can load, and one work set fewer, never fewer than one. On an
  assistance machine that is 10% more help. Warm-ups follow the lighter weight.

| Last time | Today's plan | Easy |
|---|---|---|
| 100 × 5, then 2 × 77.5 | 102.5 × 5, then 2 × 80 (a step up) | 2 × 77.5, optional 102.5 × 5 |
| 3 × 20 | 3 × 22.5 (a step up) | 2 × 17.5 (it was 2 × 20) |
| 3 × 60 | 3 × 55 (a deload) | 2 × 50 |

- **Nothing to failure**: no failure marks, drops or rest-pause, and beside the sets *Stop each set with about 3 reps left*.
- **With minutes**: the easy version is made first, then cut to the time. Accessories don't go to failure then either.

## Where it is offered

Beside *Short on time*: the + on Lift, the start sheet (Home's *Choose a different workout*), the preview, and the workout's ⋯ menu as *Make the rest easy*,
which changes the sets not done yet and has an Undo. It is no setting: the next workout is as planned.

The app never suggests it, also not after a rough check-in, and says nothing about choosing it. It replaces *go lighter*,
which the check-in offered before a workout. Days and workouts marked by that stay readable, and are left out of what
they were left out of.

## What it does to the stats

It is saved with `easy` on the workout and on each exercise that was made easier. For the week, the rotation, a planner's
session and the totals it is a workout like any other. For what comes next, an exercise that was made easier is not there:

- **Next targets, "last time", the warm-ups "like last time" and the working weight** are read as if it hadn't happened
  (`cut-sets.ts` `leavesNoTrace`). That is stronger than *same again*: a planned step up, a due deload and a
  streak of misses all stay what they were. `core/test/easy-session.test.js` holds this against every rule.
- **A top set brought back** makes its exercise a normal one. Done as planned it counts, records and the step up
  included. Missed, it leaves no trace: the day was an easy one. In a plan that steps down each set, a lighter set done before the
  top set came back is such a miss, when its plan was heavier. The same goes for an exercise finished before the rest
  was made easy, a walk or a carry included, and for one whose top set was done by then: it stays as planned.
- **The deload suggestion, leftovers and the check-in's comparisons** leave easy workouts out.
- **The summary and the history** say *Easy* and draw no arrow against last time.
- **A run/walk plan** doesn't move up.
- **Repeating an easy day** repeats what was lifted, as straight sets, and that is an ordinary workout. *Save as routine* takes
  what was planned.
- **The food check-in** counts its sets and volume, and leaves what was made easier out of the strength trend.

## Decided while building

| Question | Answer | Why |
|---|---|---|
| Back-off weight, with no top set done | The planned one, or last time's where that was lighter | An easy day is no day for a step up |
| The lighter sets once the top set is back, or was done before | As planned, those still open. One done, or given a weight of your own since, stays | A plan that steps down counts only with every set at its weight, and one rule for every plan is easier to know. Back-off sets have no say, so there one done lighter doesn't stop the top set from counting |
| Which set of last time | The one in the same place, back-off sets by back-off sets; the last one when there were fewer. With sets already taken off, the heaviest | That is how a session's rows start from last time too. Places no longer match once sets are gone |
| Last time without back-off sets | The set in the same place | Nothing should be heavier than what was done |
| Circuits, AMRAPs, EMOMs, intervals, carries, holds, cardio, stretches | As planned | "10% lighter" has no one meaning there, and few of them are what is dreaded |
| Pyramids, and plans that step down each set | The heaviest set is the top set | It is the one with nothing after it as heavy |
| Several top sets | All optional, back together | One tap |
| No plan (freestyle, "like last time") | One set more than 5% above all others is the top set | Otherwise it is a lift with equal sets |
| Lifts by the week's percentage | Like any other lift, and their one-rep max leaves out what was made easier | The percentage is the plan's, today is not |
| A short workout made easy afterwards | Its one set, 10% lighter | Never fewer than one |
| An exercise added or swapped in on the way | Added: as you set it. Swapped for an easy one: easy | A swap takes the place, and what goes for it |
| Where the optional set is kept | In `entry.optional`, beside the rows | The timers, the notification and an older version of the app then only see the sets that are asked for. An older version keeps the field and shows the lighter workout |
