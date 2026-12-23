# Progression rules

What to lift next is worked out from the log every time it is needed; nothing is stored
(`src/packages/core/progression.ts`, the file the app and the server import). Each way of progressing
is one **rule**: an object in a file of its own in `src/packages/core/progression/rules/`, listed in
`rules/index.ts`. The app's pickers, the API's checks and the MCP tools all read that list, so a rule is
known by name in its own file only.

## What happens for one exercise

`next.ts` runs the same steps for every rule and uses the rule's own part where it has one:

1. `before`: an answer ahead of everything else. The skill ladder is only this, and undulating days
   work out their day here.
2. Nothing logged yet: the plan as it stands, or `first`.
3. The plan was edited, or the session comes from another routine: start over from the plan, or `restart`.
4. The last session had sets cut and the ones done met their aims: the same target again
   ([Sets cut for time](#sets-cut-for-time)).
5. Nothing to load (a push-up logged at 0): reps, then sets (`bodyweight.ts`).
6. `next`: the rule itself, from the last session.

Sessions that fell short in a row are counted in `sessions.ts`; `progressed` lets a rule say that one
still moved forward. `lift.ts` has what most rules share: a raise and a deload on the weights you can
load (dumbbells you own, a machine's stack, an assistance machine, where less help is harder), the
Epley deload and the effort target.

## Sets cut for time

Skipping an exercise and taking a planned set off it are choices, not misses (#475, `cut-sets.ts`). A
running entry that was skipped has `skipped: true` and keeps its rows; a finished one says in `cut` how many
planned sets were cut. Warm-ups, back-off sets and sets added on top of the plan never count.

- The session is judged by the sets that were done. When each met its aim it is **neutral**: the next
  target is the weight it asked for (or more, when more was lifted), the same reps, sets and rest, and in a row of misses it is as if it was not there. It
  never raises the weight either, since the missing sets are what would have said so.
- A done set that fell short makes it a miss, as without the cut. So does a set that is still there and
  unticked, which is why *Finish early?* offers **Ran out of time**: it cuts what is left.
- Which set was cut is not stored. With different aims per set (triple progression, descending weights) a
  set is held to the lowest one it could have been.
- After a neutral session the next full one is judged as usual. Undulating days move on to the next day,
  with the estimated max from the sessions without a cut.
- A rule that moves more than weight, reps and seconds says in `again` what stays: triple progression its
  sets and their aims, shorter rests its rest. The skill ladder, which is only `before`, handles it there.
- An exercise skipped before its first set is not in the finished workout, so it has no say at all.

A session without `cut` reads as it always did: fewer sets than planned is a miss.

## A workout short on time

A workout with `short` (#476, [SHORT_ON_TIME.md](SHORT_ON_TIME.md)) can help, never hurt (`cut-sets.ts` `saysNothing`,
`sessions.ts` `readShort`):

- An exercise with every planned set done at its weight and reps, such as one planned top set, is judged as usual.
- Everything else is neutral, a set that fell short included. It stands for what it asked: unlike after sets
  cut in a normal workout, a heavier weight on the day doesn't move the next one, and the reps of one fresh set
  to failure say nothing about three.

## An easy session

An exercise with `easy` (#549, [EASY_SESSION.md](EASY_SESSION.md)) is no session for progression at all: `sessions.ts`
passes over it (`cut-sets.ts` `leavesNoTrace`), so the next target is what it was before. In such a workout an exercise that
was not made easier, such as one with its top set brought back, counts when it was done in full, and otherwise leaves no trace either.
In a plan that steps down, in full means every set at its own weight (`backoff.ts` `heavyEnough`).

## Adding a rule

1. Write `rules/<id>.ts`. `ProgressionRule` in `types.ts` explains every field; only `id`, `name`,
   `description`, `modes` and `next` are required. `linear.ts` is the shortest complete example.
2. Add it to the list in `rules/index.ts`, where the app should show it.
3. Test it in `src/packages/core/test/`: a clean session, a missed one, a deload, the first session and an
   edited plan. Add it to `progression.cut-sets.test.js` and `progression.short.test.js` too, which run every rule with a set cut
   and short on time. `easy-session.test.js` runs the rules it lists after an easy session.

That is all, unless the rule has a setting of its own (triple progression's most sets, the shortest rest).
Then it also needs a field in `model.ts`, a value for `setting` in `types.ts` and its input in
`src/apps/client/sheets/ProgressionFields.tsx`. Never rename or reuse an `id`: saved routines hold it, and
an id the app does not know reads as no progression.

## Switching rules off

Settings → Workout → Fine-tuning → Progression rules has a switch per rule. The profile keeps the ones
switched **off** (`rulesOff`), so a new rule is offered until someone says otherwise. `offeredRules`
leaves them out of every picker, and the Ladders button goes with the Skill ladder. It decides only what is
offered: a routine that already uses a rule goes on as before, and its picker still shows it.
