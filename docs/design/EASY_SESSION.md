# Easy session

A planned workout made easier for today (issue #549): for a day when the heavy set at the end of the warm-ups is what
keeps you from starting. The rule is `src/packages/core/easy-session.ts`, the sheet `src/apps/client/sheets/EasyWorkout.tsx`.
It is the sister of [SHORT_ON_TIME](SHORT_ON_TIME.md): easy decides how heavy, short how long.

## How it is made

- **A lift with a top set and lighter ones**: warm-ups and the lighter sets as planned. The top set stays on the screen as
  *optional today*, and *Do it* puts it back as it was planned.
- **Every other lift**: 10% lighter, on a weight you can load, and one work set fewer, never fewer than one. On an
  assistance machine that is 10% more help. Warm-ups follow the lighter weight.
- **Nothing to failure**: no failure marks, drops or rest-pause, and beside the sets *Stop each set with about 3 reps left*.
- **With minutes**: the easy version is made first, then cut to the time. Accessories don't go to failure then either.

## Where it is offered

Beside *Short on time*: Home, the + on Lift, the start sheet, the preview, and the workout's ⋯ menu as *Make the rest easy*,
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
  included. Missed, it leaves no trace: the day was an easy one. The same goes for an exercise finished before the rest
  was made easy, a walk or a carry included, and for one whose top set was done by then: nothing in it is lighter.
- **The deload suggestion, leftovers and the check-in's comparisons** leave easy workouts out.
- **The summary and the history** say *Easy* and draw no arrow against last time.
- **A run/walk plan** doesn't move up.
- **Repeating an easy day** repeats what was lifted, as straight sets, and that is an ordinary workout. *Save as routine* takes
  what was planned.
- **The food check-in** counts its sets and volume, and leaves what was made easier out of the strength trend.

## Decided while building

| Question | Answer | Why |
|---|---|---|
| Back-off weight, with no top set done | The planned one, a share of the planned top set | It is on the plan already, and is what makes *Do it* fit in |
| Circuits, AMRAPs, EMOMs, intervals, carries, holds, cardio, stretches | As planned | "10% lighter" has no one meaning there, and few of them are what is dreaded |
| Pyramids, and plans that step down each set | The heaviest set is the top set | It is the one with nothing after it as heavy |
| Several top sets | All optional, back together | One tap |
| No plan (freestyle, "like last time") | One set more than 5% above all others is the top set | Otherwise it is a lift with equal sets |
| Lifts by the week's percentage | Like any other lift, and their one-rep max leaves out what was made easier | The percentage is the plan's, today is not |
| A short workout made easy afterwards | Its one set, 10% lighter | Never fewer than one |
| An exercise added or swapped in on the way | Added: as you set it. Swapped for an easy one: easy | A swap takes the place, and what goes for it |
| Where the optional set is kept | In `entry.optional`, beside the rows | The timers, the notification and an older version of the app then only see the sets that are asked for. An older version keeps the field and shows the lighter workout |
