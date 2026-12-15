# What an exercise trains: patterns and muscle shares

Issue #251. How the catalogue's `pattern`, `mechanics` and `muscles` fields were filled in, so that
later edits stay consistent. Editing one exercise is described in
[catalogue/README.md](../../catalogue/README.md#what-an-exercise-trains).

## Why shares, and why this many muscles

Before, an exercise named one target muscle and a list of helpers, and the app gave the target 1 and
every helper 0.4. A front squat and a back squat came out identical, and dips and a lying triceps
extension were both just "triceps". The fine muscles are the ones where common exercises differ in
a way a lifter cares about: the triceps long head against the other two, upper against lower chest,
the three delt heads, lats against the upper back, glute max against glute med, rectus femoris
against the vasti, biceps against brachialis and brachioradialis, gastrocnemius against soleus.
Finer than that (the three vasti, the adductor heads) changes nothing anyone would act on.

## How the shares were decided

- A share is the muscle's rough part of the work over a normal rep, read from EMG and
  biomechanics studies and common coaching references, rounded to hundredths. It is an estimate,
  not a measurement: two people would land within a few hundredths of each other, not on the same
  numbers.
- Similar exercises share one profile: every flat barbell bench press has the same shares, a Smith
  bench press too. A variation gets its own profile only where it changes the work (incline,
  close grip, front squat, low bar, sumo, chest-supported row, ...). About 150 profiles cover the
  roughly 500 exercises.
- Stabilisers that only hold still (the abs in a curl, the legs in a seated press) get
  no share or a small one; grip gets a share where it usually limits the lift (deadlifts, rows,
  carries).
- `mechanics` is about the joints, not about how heavy the lift is: a face pull and an upright row
  are compound, a back extension and a leg curl are isolation. Your own say in the app
  ("main lift" or "accessory") still wins over it.

## How the app reads them

`scripts/catalogue/build.mjs` adds the shares up per body-map muscle, scales the biggest to 1, and
writes that into the muscle model of `src/packages/exercise-catalogue/data.js` as the exercise's muscle weights,
with the muscles at half the biggest or more as its primaries. Everything that already read muscle
weights (the body map, the muscle explorer, volume per muscle, suggestions) picks them up with no
change. `pattern` and `mechanics` go into the exercise list as `pt` and `mc`; `lift-kind.ts` reads
`mc` before it guesses from the name.

The fine muscles themselves stay in the catalogue for now. When the server serves the catalogue
(#252), it can hand out the entries as they are.
