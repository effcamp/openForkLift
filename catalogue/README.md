# The catalogues

The data the app ships with: every exercise it knows, one plain JSON file per body part, and the foods a new
server starts with. The app is built from these files, so a fix merged here is in the next release.
A phone keeps an older app longer than the server: it downloads the server's newer exercise catalogue
after a sync and starts with it from then on ([the package](../src/packages/exercise-catalogue/README.md)).

**Browse the exercises:** [browse/](browse/README.md), one page per body part.

## What's where

| Path | What it holds |
|---|---|
| `exercises/<body part>.json` | The exercises of one body part (`chest.json`, `upper-legs.json`, ...), a list in id order. Each entry: name, body part, equipment, movement, muscles, description, steps |
| `browse/` | Generated overview pages. Don't edit, they are rebuilt |
| `foods/` | The general foods of every server, about 16,000: USDA Foundation, SR Legacy and survey foods, the Canadian Nutrient File, and some NIH supplement labels. Generated from the published downloads ([docs/FOOD_DATA.md](../docs/FOOD_DATA.md#what-ships-with-the-server)), loaded by `src/packages/food/jobs/import/seed-catalogue.ts` |

The id is the exercise's permanent number. Workouts, routines and records store it, so **an id is
never changed, reused or deleted.** A duplicate is fixed by improving one entry, not by removing
the other.

## Fixing an exercise

Open the body part's file in `exercises/` (the browse pages say which) and search it for the id. Each
entry looks like this:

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

- **Files**: an entry lives in the file of its `bodyPart` ("upper legs" is `upper-legs.json`), and the
  entries of a file stay in id order, so a diff shows only what changed. Changing an exercise's body
  part means moving its entry to the other file. A `variantOf` entry sits in the file of the exercise
  it draws. A new exercise takes the next unused id (the highest in any file, plus one) and goes
  where that id belongs in its file. The validator says when an entry is in the wrong file or out
  of order.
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
- **pattern, mechanics, muscles, emphasis**: what the exercise actually trains. See
  [What an exercise trains](#what-an-exercise-trains) below.
- **muscleMap** (optional, older): an on/off muscle-map drawing with the body map's own muscle
  names. Kept for the entries that have no `muscles` yet; an entry with `muscles` has no
  `muscleMap`.
- **femaleVariant / variantOf**: links the same exercise drawn on a female figure. Leave as is.
- **textSource: "exercisedb"**: the original 1,324 entries. Their text came under MIT (see NOTICE.md).
  You can still improve them.

## What an exercise trains

About 500 common barbell, dumbbell, cable, machine and bodyweight exercises say what they train in
three fields, so that a front squat and a back squat, or dips and a skull crusher, come out
different on the muscle map, in the explorer and in volume per muscle. Every other exercise is
drawn from `target` and `secondaryMuscles` as before; add the fields to one when you touch it.

```json
  "category": "strength",
  "pattern": "squat",
  "mechanics": "compound",
  "muscles": {
    "vasti": 0.44,
    "rectus-femoris": 0.08,
    "glute-max": 0.2,
    "glute-med": 0.02,
    "adductors": 0.12,
    "erector-spinae": 0.08,
    "rectus-abdominis": 0.03,
    "mid-traps": 0.03
  },
  "emphasis": "The upright torso puts more of the work on the quads and less on the hips and lower back than a back squat.",
```

- **pattern**: the movement. One of `PATTERNS` in
  [`scripts/catalogue/validate.mjs`](../scripts/catalogue/validate.mjs): `squat`, `hinge`,
  `lunge`, `horizontal-push`, `vertical-push`, `dip`, `horizontal-pull`, `vertical-pull`,
  `carry`, `olympic`, and the single-joint ones (`elbow-flexion`, `lateral-raise`,
  `knee-flexion`, `calf-raise`, ...).
- **mechanics**: `compound` when several joints move under load (a squat, a row, a dip),
  `isolation` when one does (a curl, a raise, a leg extension). The app uses it to tell main lifts
  from accessories (rest times, automatic warm-ups); without it the app guesses from the name.
- **muscles**: each muscle's rough share of the work, in hundredths, **adding up to 1**. Leave out
  a muscle that only holds still. The muscles, and the body-map muscle each one counts toward:

  | Muscle | Body map | Muscle | Body map |
  |---|---|---|---|
  | `upper-traps` | Traps | `triceps-long` (long head) | Triceps |
  | `mid-traps`, `lower-traps`, `rhomboids` | Upper back | `triceps-lateral-medial` (the other two heads) | Triceps |
  | `front-delts` | Front delts | `rectus-abdominis` | Abs |
  | `side-delts` | Side delts | `obliques` | Obliques |
  | `rear-delts`, `rotator-cuff` | Rear delts | `erector-spinae` | Lower back |
  | `upper-chest`, `mid-chest`, `lower-chest` | Chest | `glute-max`, `glute-med` | Glutes |
  | `serratus` | Serratus | `rectus-femoris`, `vasti` | Quads |
  | `lats` (with teres major) | Lats | `hamstrings` | Hamstrings |
  | `biceps`, `brachialis` | Biceps | `adductors` | Adductors |
  | `brachioradialis`, `forearm-flexors`, `forearm-extensors` | Forearms | `hip-flexors` | Hip flexors |
  | `gastrocnemius`, `soleus` | Calves | `tibialis` | Shins |

  The build adds the shares up per body-map muscle and scales them so the biggest is 1: that is
  how much one set counts for each muscle. Muscles at half the biggest or more are shown as the
  main muscles.
- **emphasis** (optional): one or two sentences on what sets this exercise apart from its
  neighbours, when the shares don't say it ("With the arms overhead the long head is stretched").
  The app shows it after the description.

The shares are informed estimates (EMG and biomechanics studies, common coaching references),
not measurements, and they are ours: don't copy another site's numbers. How they were decided, so
later edits stay consistent: [docs/design/EXERCISE_MUSCLES.md](../docs/design/EXERCISE_MUSCLES.md).

### Updating one exercise

1. Find the exercise by its id in its body part's file in `exercises/` and change `pattern`, `mechanics`, `muscles` or `emphasis` (or
   add all three of the first to an exercise that has none; remove its `muscleMap` then).
2. Keep the shares adding up to 1: if you give one muscle more, take it from another.
3. Run `node scripts/catalogue/build.mjs` and commit the exercise with the regenerated files.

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
