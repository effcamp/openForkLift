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
4. Nothing to load (a push-up logged at 0): reps, then sets (`bodyweight.ts`).
5. `next`: the rule itself, from the last session.

Sessions that fell short in a row are counted in `sessions.ts`; `progressed` lets a rule say that one
still moved forward. `lift.ts` has what most rules share: a raise and a deload on the weights you can
load (dumbbells you own, a machine's stack, an assistance machine, where less help is harder), the
Epley deload and the effort target.

## Adding a rule

1. Write `rules/<id>.ts`. `ProgressionRule` in `types.ts` explains every field; only `id`, `name`,
   `description`, `modes` and `next` are required. `linear.ts` is the shortest complete example.
2. Add it to the list in `rules/index.ts`, where the app should show it.
3. Test it in `src/packages/core/test/`: a clean session, a missed one, a deload, the first session and an
   edited plan.

That is all, unless the rule has a setting of its own (triple progression's most sets, the shortest rest).
Then it also needs a field in `model.ts`, a value for `setting` in `types.ts` and its input in
`src/apps/client/sheets/ProgressionFields.tsx`. Never rename or reuse an `id`: saved routines hold it, and
an id the app does not know reads as no progression.

## Switching rules off

Settings → Workout → Fine-tuning → Progression rules has a switch per rule. The profile keeps the ones
switched **off** (`rulesOff`), so a new rule is offered until someone says otherwise. `offeredRules`
leaves them out of every picker, and the Ladders button goes with the Skill ladder. It decides only what is
offered: a routine that already uses a rule goes on as before, and its picker still shows it.
