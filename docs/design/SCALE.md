# Reading a scale over Bluetooth

*Settings → Your scale*, off by default, on Android 12 and later. ForkLift connects to the scale while somebody
stands on it and shows the weight and everything that follows from it. A **try-out**: nothing is saved,
synced or sent (PLAN.md, decision 25).

## Who does what

| Part | Where | Job |
|---|---|---|
| `ScaleCard.tsx`, `ScaleSettings.tsx` | `src/apps/client` | The card on every screen, the settings page |
| `store/useScale.ts`, `lib/scale.ts` | | The switch, the card's life, which scale is yours and the unit on its display (`forklift-scale.json`, on this phone only) |
| `packages/core/scale.ts` | | Whose body it is worked out for, and whether it can be you |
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
