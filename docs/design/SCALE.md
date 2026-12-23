# Reading a scale over Bluetooth

*Settings → Your scale*, off by default, on Android 12 and later. ForkLift connects to the scale while somebody
stands on it, shows the weight and everything that follows from it, and saves it. It also brings in the history that
openScale has (PLAN.md, decision 25).

**Not connected to the profile yet.** The last connection waits for step 8 of the sync rewrite (#502): see [What is
left to connect](#what-is-left-to-connect). Until then a release build is a **try-out**: nothing is saved, synced or
sent, and the history is not offered. A debug build keeps weigh-ins in memory until the app closes, and says so.

## Who does what

| Part | Where | Job |
|---|---|---|
| `ScaleCard.tsx`, `ScaleSettings.tsx` | `src/apps/client` | The card on every screen, the settings page |
| `store/useScale.ts`, `lib/scale.ts` | | The switch, the card's life, which scale is yours and the unit on its display (`forklift-scale.json`, on this phone only) |
| `packages/core/scale.ts` | | Whose body it is worked out for, and whether it can be you |
| `packages/core/scale-log.ts`, `body-values.ts` | | Which weigh-ins are the same one, which source wins, what is kept in which unit, and Undo |
| `lib/weigh-in-place.ts` | `src/apps/client` | The one way into the log: `saveWeighIn`, `importWeighIns`, `previewImport`, `undoWeighIns` |
| `lib/weigh-in-stand-in.ts` | | What stands behind it in a debug build |
| `sheets/OpenScaleSheet.tsx`, `lib/openscale.ts` | | openScale's history: the steps on the screen, and its values as ours |
| `OpenScalePlugin.java`, `OpenScaleRead.java` | `src/apps/android` | Reads openScale's own data on this phone |
| `ScalePlugin.java` | `src/apps/android`, `scale/` | The page's calls, the permission, the app coming and going |
| `ScaleSession.java` | | When to look, connect and stop. No Android in it |
| `ScaleRadio.java` | | The seam to Bluetooth: `AndroidScaleRadio` on a phone, `FakeScaleRadio` in tests and the debug build |
| `ScaleDriver.java`, `QnScale.java`, `TrisaBody.java` | | One kind of scale: its messages and its formulas |

**Another scale** is one more `ScaleDriver` and a line in `ScaleDrivers.java`, which decides by name and
services who reads what.

## When it listens

Only with the switch on, a scale picked, ForkLift on the screen and no workout running.

- The first minute after the app comes to the screen, and after each weigh-in, at full strength (Android's "low
  latency"). After that "balanced", about a quarter of the time: finding the scale then takes a few seconds more.
- Android allows five scans started in 30 seconds and is silent about a sixth, so at most four are started in 31
  seconds. It also turns a scan older than ten minutes into one that finds nothing by itself, so each
  is started anew after nine.
- Everything ends: the search after a minute, an attempt to connect after 15 seconds, a silent connection after 30
  seconds, any connection after five minutes. After an attempt that brought nothing the next one waits 1.5 seconds,
  growing to 30.

## What it shows

| Value | From |
|---|---|
| Weight, resistance | The scale |
| Body fat, water, muscle, bone | The resistance, weight, height, age and sex (`TrisaBody`, openScale's formulas for these scales) |
| BMI | kg ÷ m² |
| Lean mass | The weight without the fat |
| Resting energy | Mifflin-St Jeor: 10 × kg + 6.25 × cm - 5 × age, + 5 (male) or - 161 (female) |

openScale also shows the energy of a whole day, from an activity level set there. ForkLift works that out from food
and weight instead, so it is left out. ForkLift knows the year of birth and not the day, so before the birthday
the age is one more than openScale's: about 0.1 % of body fat and 5 kcal.

**Somebody else.** A weight more than 4 kg from the last weigh-in, plus 0.15 kg for each day since, 10 kg at most, is
not yours. Then only the weight is shown: the rest would be worked out with the wrong height and age. Two people of about
the same weight look the same to a scale.

## What is saved, and when

- **Close to your last weigh-in**: saved at once. The card says *Saved* and has *Undo*.
- **Far off, or no earlier weigh-in to tell by**: the card asks *Is this you?* and nothing is saved before the yes. The
  question stays for two minutes; after that, and after a tap that puts the card away, it waits on the settings page.
  No answer is no.
- **After a No or an Undo** the card says *Not saved*, with a way back.
- The resistance often comes some seconds after the weight. It is added to the weigh-in that is there, and one Undo takes
  back both. Stepping on again within five minutes with about the same weight is the same weigh-in too.

| Kept as | What | Unit |
|---|---|---|
| the reading's `w` | Weight | The profile's unit, one decimal, like every weigh-in |
| `fat`, `muscle` | Body fat, muscle | % |
| `water`, `lean`, `bone` | Body water, lean mass, bone mass | kg. The scale gives water in %: it is turned into kg of the weight measured |
| `bmr` | Resting energy | kcal a day |
| `visceral` | Visceral fat (only from openScale's history) | openScale's own number, no unit |
| `ohm` | Resistance | Ω, as the scale sent it |

BMI is not kept: it follows from weight and height. The names and what a body can have are in `body-values.ts`.

## Which weigh-ins are the same one

Two readings within **five minutes** of each other and **0.2 kg** are one weigh-in, whoever wrote them. Of two, the
better source counts: a weight typed or corrected by hand, then our own scale, then openScale's history, then the health
hub. So a copy that openScale Sync puts into Health Connect does not come in beside ours, before or after it, and
its body values do not either. A weigh-in that is there already gets what it lacks.

How the log remembers it, all inside what a day and a value already are:

- a weigh-in of ours has its moment in its id: `s…` from the scale, `o…` from openScale, then the milliseconds in base 36;
- a reading that a scale gave has `seen: { t, kg }`, the moment and the kilograms measured. It stays when somebody corrects
  the weight or the time, so that another copy is still known;
- each value has the key `<reading>-<kind>`; a reading whose id is unique only within its day has the day in it
  (`0@2026-01-05-fat`). It goes, moves and comes back with its weigh-in;
- a deleted reading leaves its moment and weight in the day's `gone`, so no copy of it comes back from anywhere. One taken
  back with Undo leaves nothing and may come again.

Two things it can't tell: a weigh-in **typed** in another time zone has only its minute, so openScale's copy of it is taken
for another one; and one of the health hub that was corrected by hand before this existed has lost what was measured.

## openScale's history

openScale lets other apps read its data through a content provider, once the person allows it. ForkLift asks for
the people in it and for one person's measurements, with their exact times and units, and puts them through the same rules.
The screen shows how many are new, from when to when, and how many are here already, before anything is saved.

- **Only reading.** openScale has one permission for reading and writing. ForkLift never writes: a test
  (`android-permissions.test.js`) fails when the plugin so much as names a call that could.
- It needs an openScale whose provider names each value (API 3); an older one is asked to be updated.
- What ForkLift has no place for (a waist, a comment) stays in openScale, and the screen names it.
- Entries without a weight are left out and counted.

## What is left to connect

`weighInPlace()` in `lib/weigh-in-place.ts` answers null in a release build. Connected, it answers

```ts
{ log: () => useStore.getState().S, edit: change => editGymRecords(change), deletedAt: day => … }
```

and everything on this page works as it does in a debug build. Step 8 has to offer:

1. **One edit is one save.** `edit` runs one function over the log, and all it changed is saved, or nothing when it
   throws. An imported history is thousands of values in one such edit, and goes to the server in as many calls as it
   needs. Undo is an edit too: it takes records away and puts earlier ones back.
2. **Two weigh-ins on one day** that both stay when two devices, or the scale and the health hub, each add one while
   apart. Today a day is one record named by its day and last edit, so an added reading deletes one record and writes
   another. A record for each reading, named by the reading's id, would settle it.
3. **The body values with their reading.** Today each is an entry of its own in `bodyComp`. That works, and is
   large: 1,000 weigh-ins with all eight values are 8,000 records and 900 KB in the save, which is written whole on each
   change. The same numbers on the reading they belong to are 110 KB and no more records. Recommended before the history
   comes in, since moving them later means moving them on every device. `scale-log.ts` then changes where it has `valueKey`;
   the hub's values have no reading and stay in `bodyComp`.
4. **The names above**: the kinds `muscle`, `visceral` and `ohm`, the sources `scale` and `openscale`, on
   readings and on values, and `seen` on a reading. They must pass the checks on saved data, in the app and on the server.
5. **When a day was deleted**, for `deletedAt`: an old weigh-in must not come back with the history. A single reading's
   deletion is in the day's `gone`, which goes when the whole day does, and a day that was deleted and then weighed on
   again has forgotten it. A deletion kept for each reading, with its moment and weight, would settle that too.
6. **An answer for a full or failing store**: `edit` throws, and the card says *Could not save it*.

## The unit on the scale's own display

Every connection begins with a message (0x13) that sets the unit the scale shows. openScale knows two values for it, kg
and lb, and none that leaves the display as it is. Nor do these scales reliably say what they show: one comment in openScale calls
a byte of the weight message the unit, but in its recording of another scale that byte is 0xFE, and the first
layout has no such byte. So the display has its own setting on the page, kg unless changed, and
the app's unit has no say in it. The card and the page stay in the app's unit.

## When it does not work

*Copy details* has the steps and the raw messages of the last connection, from memory. It holds weights, so it is
not in Android's log or in a problem report. The first line of a connection has the name, services and maker's
data the scale sends, which say which protocol it speaks.
