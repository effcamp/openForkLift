# The catalogues

The data the app ships with: every exercise it knows, one plain JSON file each, and the foods a new
server starts with. The app is built from these files, so a fix merged here is in the next release.

**Browse the exercises:** [browse/](browse/README.md), one page per body part.

## What's where

| Path | What it holds |
|---|---|
| `exercises/<id>.json` | One exercise: name, body part, equipment, muscles, description, steps |
| `browse/` | Generated overview pages. Don't edit, they are rebuilt |
| `foods/` | The general foods of every server, about 16,000: USDA Foundation, SR Legacy and survey foods, the Canadian Nutrient File, and some NIH supplement labels. Generated from the published downloads ([docs/FOOD_DATA.md](../docs/FOOD_DATA.md#what-ships-with-the-server)), loaded by `src/packages/food/jobs/import/seed-catalogue.ts` |

The id is the exercise's permanent number. Workouts, routines and records store it, so **an id is
never changed, reused or deleted.** A duplicate is fixed by improving one entry, not by removing
the other.

## Fixing an exercise

Open `exercises/<id>.json` (the browse pages link straight to it) and press the pencil on GitHub.

```json
{
  "id": "0025",
  "name": "barbell bench press",
  "bodyPart": "chest",
  "equipment": "barbell",
  "target": "pectorals",
  "secondaryMuscles": ["triceps", "shoulders"],
  "category": "strength",
  "description": "The classic flat-bench press. Builds the chest, front shoulders and triceps.",
  "instructions": [
    "Lie on a flat bench with your eyes under the bar and your feet flat on the floor.",
    "..."
  ]
}
```

- **name**: lowercase, equipment first ("dumbbell incline curl"). The app capitalises it.
- **bodyPart, equipment, target, secondaryMuscles, category**: only the words listed at the top of
  [`scripts/catalogue/validate.mjs`](../scripts/catalogue/validate.mjs). The app filters by them
  and draws the muscle map from them, so a new word needs app support first. Ask in an issue.
- **description**: one or two sentences on what the movement is and what it trains.
- **instructions**: 4 to 7 short steps, second person ("Brace your core..."). No em dashes.
- **hold** (optional): `true` for an exercise that is only ever held, never repeated: a plank, a
  wall sit, a lever, a hang. Added to a workout or a routine, it starts as a timed hold. Leave it
  out when the exercise moves (a plank with taps, a Pallof press).
- **assisted** (optional): `true` when the weight logged is help, not load (a cable or counterweight
  that lifts part of you), so less is harder and progression goes down. A leverage machine with
  "assisted" in its name is read that way already; anything else needs this.
- **track** (optional): `"distance"` for a carry, a sled push or drag, or a sprint: done over a
  distance, so it starts as metres per set with a load (the lifter can still switch it to reps or
  time). Never together with `hold`.
- **needs** (optional): `["bench"]` and/or `["pull-up bar"]` when the exercise needs one but its
  name doesn't say so: a dumbbell fly lies on a bench, an inverted row hangs under a bar. A name
  with "bench", "incline", "pull-up" or "chin-up" already counts, so leave it out there. An
  equipment profile without that kit hides the exercise.
- **machineKind**: required when the equipment is a machine (leverage machine, sled machine, smith
  machine, assisted), and only then. It names the machine you need, so an equipment profile can say
  "leg press yes, leg extension no": `leg-press` covers the lever and the 45° sled ones alike, a
  Smith leg press is `smith`. The list is `MACHINE_KINDS` in
  [`scripts/catalogue/validate.mjs`](../scripts/catalogue/validate.mjs); `other` is for a machine
  no card fits, `none` for an "assisted" exercise that needs no machine (a partner, a band).
- **muscleMap** (optional): a more precise muscle-map drawing with the body map's own muscle names
  and weights from 0 to 1. Only needed when target and secondaryMuscles don't draw it right.
- **femaleVariant / variantOf**: links the same exercise drawn on a female figure. Leave as is.
- **textSource: "exercisedb"**: the original 1,324 entries. Their text came under MIT (see NOTICE.md).
  You can still improve them.

## Rules that keep this open

1. **Write it yourself.** Don't copy names, descriptions or steps from other apps, websites, books
   or datasets. Short, correct, plain beats long.
2. **No pictures or animations.** Upstream's were licensed for openGym only and are not here. Don't add
   exercise media to the repository.
3. **No medical advice.** Describe the movement, not treatments.

## Checking your change

The Release workflow checks it too, and says which file and field is wrong:

```sh
node scripts/catalogue/validate.mjs     # checks every entry
node scripts/catalogue/build.mjs        # regenerates the app's data files and browse/
```

Commit the regenerated files with your change.
