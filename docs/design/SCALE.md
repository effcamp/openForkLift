# Reading a scale over Bluetooth

*Settings → Your scale*, off by default, on Android 12 and later. ForkLift connects to the scale while somebody
stands on it, shows the weight and everything that follows from it, and saves it. It also brings in the history that
openScale has (PLAN.md, decision 25).

## Who does what

| Part | Where | Job |
|---|---|---|
| `ScaleCard.tsx`, `ScaleSettings.tsx` | `src/apps/client` | The card on every screen, the settings page |
| `store/useScale.ts`, `lib/scale.ts` | | The switch, the card's life, which scale is yours and the unit on its display (`forklift-scale.json`, on this phone only) |
| `packages/core/scale.ts` | | Whose body it is worked out for, and whether it can be you |
| `packages/core/scale-log.ts`, `body-values.ts` | | Which weigh-ins are the same one, which source wins, what is kept in which unit, and Undo |
| `lib/scale-saves.ts` | `src/apps/client` | The one way into the log: `saveWeighIn`, `importWeighIns`, `previewImport`, `undoWeighIns` |
| `sheets/OpenScaleSheet.tsx`, `lib/openscale.ts` | | openScale's history: the steps on the screen, and its values as ours |
| `OpenScalePlugin.java`, `OpenScaleRead.java` | `src/apps/android` | Reads openScale's own data on this phone |
| `ScalePlugin.java` | `src/apps/android`, `scale/` | The page's calls, the permission, the app coming and going |
| `ScaleSession.java` | | When to look, connect and stop. No Android in it |
| `ScaleRadio.java` | | The seam to Bluetooth: `AndroidScaleRadio` on a phone, `FakeScaleRadio` in tests and the debug build |
| `ScaleDriver.java`, `QnScale.java`, `TrisaBody.java` | | One kind of scale: its messages and its formulas |

**Another scale** is one more `ScaleDriver` and a line in `ScaleDrivers.java`, which decides by name and
services who reads what.

## When it listens

Only with the switch on, a scale picked, ForkLift on the screen, no workout running and no
[Bluetooth tape](MEASURING.md#when-it-looks-and-when-it-stops) in use in a round of measurements.

- The first minute after the app comes to the screen, and after each weigh-in, at full strength (Android's "low
  latency"). After that "balanced", about a quarter of the time: finding the scale then takes a few seconds more.
- Android allows five scans started in 30 seconds and is silent about a sixth, so at most four are started in 31
  seconds, those for the tape included (`ScanStarts.java`). It also turns a scan older than ten minutes into one that finds nothing by itself, so each
  is started anew after nine.
- Everything ends: the search after a minute, an attempt to connect after 15 seconds, a silent connection after 30
  seconds, any connection after five minutes. After an attempt that brought nothing the next one waits 1.5 seconds,
  growing to 30.

## What it shows

| Value | From |
|---|---|
| Weight, resistance | The scale |
| Body fat, water, muscle, bone | The resistance, weight, height, age and sex (`TrisaBody`, openScale's formulas for these scales) |
| BMI | kg ÷ m², of the weight as it is kept |
| Lean mass | The weight without the fat |
| Resting energy | Mifflin-St Jeor: 10 × kg + 6.25 × cm - 5 × age, + 5 (male) or - 161 (female) |

openScale also shows the energy of a whole day, from an activity level set there. ForkLift works that out from food
and weight instead, so it is left out. ForkLift knows the year of birth and not the day, so before the birthday
the age is one more than openScale's: about 0.1 % of body fat and 5 kcal.

**Since the weigh-in before** (`lib/scale-lines.ts`, #621). A saved weigh-in shows a small arrow and the difference beside the weight and
under each value, with the day it is held against: the last day before its own that has a weight (`dayBefore` in
`core/scale-log.ts`), by the value the app takes for that day.

- It is the difference of the two numbers as shown, so it never contradicts them. Nothing is said where they are the same, or
  where that day has no such value. A value from Health Connect is another formula's and counts as none.
- The weight's difference is the one on the Body weight card, but for a day with more than one weigh-in, or with a weight typed within
  minutes of the scale's: the scale's card is about what the scale just said, the Body weight card about the weight that counts for the day.
- The BMI is worked out from the weight in tenths and the height as it is now, on both days, as everywhere else in the app.
- Green and red only where a direction means something: weight and BMI by the target weight, less body fat, more muscle and lean mass.
- A question, a No and an Undo show no difference: it may be somebody else.

**Somebody else.** A weight more than 4 kg from the last weigh-in, plus 0.15 kg for each day since, 10 kg at most, is
not yours. Then only the weight is shown: the rest would be worked out with the wrong height and age. Two people of about
the same weight look the same to a scale.

## What is saved, and when

- **Close to your last weigh-in**: saved at once. The card says *Saved* and has *Undo*.
- **Far off, or no earlier weigh-in to tell by**: the card asks *Is this you?* and nothing is saved before the yes. The
  question stays for two minutes; after that, and after a tap that puts the card away, it waits on the settings page.
  No answer is no.
- **After a No or an Undo** the card says *Not saved*, with a way back. An Undo counts as deleting it, so no copy of it comes
  in through Health Connect. Of a No nothing is kept, not even that: it may be anybody's.
- **Could not save it** means the phone had no room. The weigh-in is then only in memory, and *Try again* saves it.
- Saved is on this phone, with or without a connection. It goes to the server like every other edit.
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

How the log remembers it. Each weigh-in is a record of its own (docs/design/SYNC.md), and all of it is on that record:

- one of ours has its moment in its id: `s…` from the scale, `o…` from openScale, then the milliseconds in base 36. So the
  same history brought in on two phones is the same records;
- a reading that a scale gave has `seen: { t, kg }`, the moment and the kilograms measured. It stays when somebody corrects
  the weight or the time, so that another copy is still known;
- the values are in its `body`, so they go, move and come back with it. The health hub's own copy of such a value, in
  `bodyComp`, goes when ours comes in;
- a deleted one leaves its moment and weight in `weighInsGone`, so no copy of it comes back from anywhere. A history taken
  back with Undo leaves nothing there and may come again.

Typing a weight that the scale already gave corrects it: the typed weight counts, and the scale's values stay on it.

What it can't tell:

- a weigh-in **typed** in another time zone has only its minute, so openScale's copy of it is taken for another one;
- one of the health hub that was corrected by hand before this existed has lost what was measured;
- two phones that take in the same weigh-in before they have heard of each other, one from the scale and the other through
  Health Connect, each keep theirs, and both show two. Delete one. On one phone this can't happen.

## openScale's history

openScale lets other apps read its data through a content provider, once the person allows it. ForkLift asks for
the people in it and for one person's measurements, with their exact times and units, and puts them through the same rules.
The screen shows how many are new, from when to when, and how many are here already, before anything is saved.

- **Only reading.** openScale has one permission for reading and writing. ForkLift never writes: a test
  (`android-permissions.test.js`) fails when the plugin so much as names a call that could.
- It needs an openScale whose provider names each value (API 3); an older one is asked to be updated.
- What ForkLift has no place for (a waist, a comment) stays in openScale, and the screen names it.
- Entries without a weight are left out and counted.
- All of it is saved, or none: when the phone has no room for it, nothing of it stays.

## Who reads it on the server

| Reader | What it takes |
|---|---|
| Food's check-in and *food and weight* | The day's weight, and the day's first body fat, from the weigh-ins and `bodyComp` (`packages/db/body.ts`) |
| `tokenHealth.days` and `.day` | The same, with lean mass, bone, water and resting energy. Where the log has no such day, Health Connect's records |
| `get_bodyweight` | The weigh-ins, without the scale's values |
| `get_measurements` | The scale's values, a line a day, beside what was measured by hand, and whether each changed ([below](#is-it-a-change)) |

A token for body weight alone gets the weigh-ins without `body`, and one for body measurements alone nothing that is on a
weigh-in: the values need both, since the weight follows from them. The one exception is the body fat in % in *food and
weight*, which goes with body measurements as it always did; the masses there need both.

## Over time

*Body weight → Everything from your scale*, on Home and in Stats (`/stats/scale`, `views/ScaleStats.tsx`): one value large with its trend, all
of them as a list, and what the weight is made of, for 1M, 3M, 1Y or All. The row is there only when a scale, or another one
through Health Connect, gave something besides the weight. The rules are `packages/core/scale-course.ts`; nothing is stored for it.

**The body weight card** (`components/BodyWeightCard.tsx`) is the same one on Home and in Stats, with one choice of days for both.
It shows the last weight and the last body fat as measured, each with its day; the dots of the chart are those values and its line is
their trend. This page shows the trend of each, so the two can differ by a little. On a day with several readings the card takes the
body fat nearest that day's weigh-in, this page the one your *daily value* setting asks for. The card also counts body fat typed in Body measurements, which wins on its day (`lib/body-fat.ts`); this page has only what a scale
gave. Body fat from after the last weigh-in is on the card with its date, but not yet in the chart, which ends with that weigh-in.

**A scale measures two things: weight and resistance.** The rest is worked out from those and height, age and sex. For a
made-up man of 175 cm, 75 kg, 35 years and 500 Ω, `TrisaBody` moves the body fat by −0.55 points for 1 kg less, and by +0.11
points for 10 Ω more. So the other graphs mostly draw the weight again, and of any lost kilo, whatever it was, the formula calls
about two thirds fat. The page says so once, and gives no verdict such as fat loss or recomposition.

- **A day's value** follows the profile's daily value (first, average, last), like the weight.
- **Lean mass** is worked out from weight and body fat on days without one of its own. BMI is worked out from weight and height.
  *Fat* in kg goes by the body fat, so by the weight the scale saw, also when that was corrected since.
- **Another source**: what came through Health Connect was worked out by a formula we don't know. It has a line of its own, the
  earlier one of the two fainter, with a mark where one took over from the other. The small lines, what the weight is made of
  and every change go by the latest source alone.
- **The line begins in the middle of the first week's weigh-ins** (`trendAlong`), as on Home and in Stats. From the very first one, an odd
  morning kept it under or over all the dots for weeks: a climb in the picture, beside the words "About the same".
  The food check-in keeps its own beginning, the first weigh-in (`trendOf`), so its numbers are as they were. The two differ by what is left of
  the first weigh-in's distance from that middle: of 1 kg, about 0.2 kg after two weeks and less than 0.05 kg after a month.
- **What the weight is made of** is a graph each for fat and for everything else. Both span the same number of kilos, at least 3, so
  a kilo is seen, and is as high in one as in the other.

**One weigh-in** opens in *All weigh-ins* to all the scale said with it (`saidWith` in `core/scale-log.ts`), the button to edit it included.
Of several on a day each has its own. A value from Health Connect or Apple Health has only its moment, so it is shown with that day's
nearest weigh-in, never in place of a value that one has itself, and not when it came with a deleted one. A weigh-in without such values opens to be edited, as before.

### Is it a change?

Trend against trend (`core/weight-trend.ts`), from the first day of the range to the last. There are three answers:

| | When |
|---|---|
| "−0.8 points" | The trend moved by more than the limit, and would have without the weigh-in that counts most at either end |
| "About the same" | It did not |
| "Not enough to tell" | Fewer than 6 weigh-ins, less than 10 days from the first to the last, or it all hangs on one weigh-in before or after a long break |

**The limit is 1.5 times the person's own scatter**, of the latest 60 weigh-ins of that source. The scatter is how far each lies
from the straight line between the one two before and the one two after it, the middle one of all these distances, made a
standard deviation. A steady loss is so no scatter, and one odd morning doesn't count. Two away, because water that is up today is partly up tomorrow too,
and next-door neighbours would look calmer than they are. There is also a least limit for each value (0.2 kg of weight, 0.5
points of body fat, as in *Food and weight*, ...), however steady somebody is.

**Without the one that counts most**: the change is worked out again without the weigh-in that makes up most of the trend at the
start, and without the one that does at the end. In a range that begins in the first month it is also worked out without each one of the first
week, since the line begins in the middle of those. The first weigh-in after a break is nearly all of its trend, and in a first week with two
each is half of where the line begins; without this an odd one would be a change for weeks.

What it answers, for made-up people whose mornings differ by 0.5 kg (one standard deviation), without and with water that is half carried over
to the next day:

| | A change | About the same | Not enough |
|---|---|---|---|
| Two weeks, steady | 0 to 2 % | 98 to 100 % | |
| The same, the first or the last morning 2 kg up | 0 to 3 % | 97 to 100 % | |
| A steady month or year, with weigh-ins before it | 0 to 2 % | 98 to 100 % | |
| Steady, weighed twice a week, one of the first two 2 kg up | 6 to 9 % | 91 to 94 % | |
| A steady month or year from the very first weigh-in on | 0 to 5 % | 95 to 100 % | |
| 2 kg lost in two weeks, daily | 17 to 29 % | 71 to 83 % | |
| 2 kg lost in two months, daily | 99 % | 1 % | |
| The same, weighed once a week | 80 to 82 % | 18 to 20 % | |
| Back after a month, 2 kg lighter, first weigh-in | 0 to 1 % | 1 to 2 % | 98 % |
| The same after a week of weigh-ins | 100 % | | |

`packages/core/test/scale-course.test.ts` checks this. The trend lags a steady loss by about nine days, so the number shown is somewhat less than what was lost, and
two weeks are often too short to name even a quick loss.

**The weekly number under the body weight graph** (`core/weight-rate.ts`, on Home and in Stats) goes by the same rule, for typed weigh-ins too, on
the days of this page at 1M. Without a change it says "About the same since ..." or "Not enough to tell yet", and then only a range
to hold can be on pace. With one it says how much a week:

- The number is the straight line through the weigh-ins of the last 21 days, not the trend's difference, which lags: of 0.6 kg a week
  begun a month ago that shows 0.4. So it can be more than this page's change divided by the weeks. Through 30 days, the steady
  ones before a new cut make it look slower than it is for a week longer.
- Where the days this page compares, at that rate, would come to less than the limit, or to the other direction, while the trend did change (after the
  end of a cut), there is no weekly number and no pace: the line then says what this page says, "−1 kg since ...". Of a slow change
  only the steeper lines are therefore shown, so that number tends to read high.
- It takes 6 weigh-ins in those 21 days, with at least 10 days from the first to the last. With fewer there is no weekly number and no pace either.
- This page at 3M, 1Y or All compares other days, and may say something else. Both name the day they begin at when they name a change.

One weigh-in moves the trend no further than if it were 2.5 % off (15 % for fat, its kilos, the visceral fat and the resistance), so that a wild one counts only so far.
For each week without a weigh-in that is as much again: after months off a body can really be ten kilos lighter, and with the limit of a
single day the trend would have been kilos off for weeks. The weight charts and the check-in do the same.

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
