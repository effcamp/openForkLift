# Measuring yourself with a tape

The guided round of body measurements (issue #552): Stats, *Body measurements*, *Measure step by step*. One spot per screen, with a
picture of where the tape goes. The rules are `src/packages/core/measure-round.ts`, the screen `src/apps/client/views/MeasureRound.tsx`,
the pictures `src/apps/client/components/TapeSpot.tsx`. The long form stays, for single values and for what a tape doesn't measure.

## The spots

Fourteen, from the top down, left before right. The words on the screen are the definition: another place makes another number.

| Spot | Where |
|---|---|
| Neck | Just below the larynx |
| Chest | Across the nipples, relaxed, breathed out normally |
| Waist | At the navel, belly relaxed, breathed out normally |
| Hips | Around the widest part of the backside |
| Forearms | At the thickest part, arm hanging, hand relaxed |
| Upper arms, relaxed | At the thickest part, arm hanging |
| Upper arms, flexed | At the highest point, elbow bent, muscles tensed |
| Thighs, calves | At the thickest part, relaxed, weight on both feet |

The pictures are ours: a piece of the app's body map with a tape drawn on it, and a bent arm, since the map's arms hang down.

## A round

- **What is due is picked**: the waist after 2 weeks, the rest after 4, each up to three days early; what was never measured is
  due. A field that is switched off in *Choose measurements* is not picked, also when it is one side of a pair. With nothing due it
  is all of them.
- **Twice each**, with the tape taken off in between. Two within 1 cm: the average counts. Further apart: a third, and the middle
  one of the three counts. *Once is enough* and *Keep the average* go on without. 1 cm is a guess to start from. More tries make
  the error smaller ([below](#is-it-a-change)).
- **Every try is saved as it is typed**, so a round is left at any time and goes on later the same day, at the first spot that is
  neither measured nor skipped. One that was left after its first try counts as measured, and offers *Measure once more*. No
  connection is needed.
- **Measuring again** leaves the value as it is until there is a new one.
- **The day** is the one on which *Start* was tapped, also past midnight. Three hours after the last value the next day is another
  round, so an app left open in the evening does not put the morning's numbers under the day before.
- A number under 10 or over 250 cm is a slip of the finger, and is asked for again.
- The first round has no last value and doesn't mention one.
- At its end it offers to remind of the next one ([check-in reminders](../../src/packages/core/checkin-reminder.ts)), and lists what
  would come how often. Nothing is switched on without that button, and a schedule somebody set already stays.

It says nothing about a number: no praise, no warning, no colour.

## The exact place

The words say roughly where; an arm or a thigh has no mark on it. So a spot can have a picture with the tape on and a short note
("15 cm above the kneecap"), and the round shows both each time (`packages/core/measure-place.ts`, `components/SpotPlace.tsx`,
`sheets/SpotPlaceSheet.tsx`).

- **One picture per spot, the first one.** Compared with the last one, the place would move a little each time and nobody would
  see it. It can be replaced, after a tap that says so, and removed in the full view.
  Of two that are taken in a row, the later one stays, whichever is ready first.
- **This is not progress photos** (cut, FEATURES.md §7). There is one per spot, of the place, with no series, no comparison and no
  look at the body. Nothing in the app lists them elsewhere.
- **Made small on the phone first** (`lib/media-ingest.ts`, 1600 px), which also leaves out where it was taken. Then it is sent like
  every photo, and waits on the phone while there is no connection. Another device
  fetches the pictures ahead, on a connection that is not metered, so that a round shows them offline.
- **For the owner alone.** The file needs a signed-in session, and no API token reads the picture, its hash or the note: the
  whole map is `token: 'none'` in `synced.ts` (`services/api/test/server-spot-photos.test.js`).
- **Without the camera** the round goes on as before. Saying no to it only says how to allow it.
  What was typed, in the note and in the round's field, is there again when Android closed the app behind the camera.
- **No problem report shows it.** Reports can be published, so none takes a picture of the screen while one's own picture or note is
  on it (class `own-place`, `lib/problem-report.ts`).
- **An older server** would throw away a file that only a spot names, and would show the note to API tokens as it does a setting.
  With one of those neither is offered: the app goes by `media.spots`. Without a connection at the start the app can't know, and
  offers both.

## Is it a change?

A tape is not exact, and neither is a body. Two values of a spot differ also when nothing has changed. So the app calls a difference
a change only when it is larger than measuring alone makes it (`packages/core/measure-error.ts`). There are three answers:

| | On the screen |
|---|---|
| More than the error | "−6.5 cm since 12 Sept, more than the measuring error of about 4.5 cm" |
| Not more than it | "Since 12 Sept no change beyond the measuring error of about 4.5 cm". No number: the values are in the history |
| Nobody knows the error | "Before: 18.2 %, on 12 Sept". The value before, and no word about a change |

The first day of the chart's range is what it compares with, or the value before when the latest is alone in the range. The chart
draws the error as a band around the values, and its scale makes room for it, so that half a centimetre doesn't look like a cliff.
The band is made for comparing two days: where they overlap, the two don't differ by more than the error. It is half of the smallest
difference that counts, and not the range the true value is sure to be in. Like the round, it is facts only: no praise, no warning, no
colour that means good or bad.

### The error of one value

A value is off by two things, and they add up as squares:

- **The hand**: the tape sits a little differently each time it is put on. A second try the same day shows it, and more tries
  make it smaller. Of its variance, all is left in one try and half in the average of two. The middle one of three counts like two:
  a third is only asked for when the first two were apart, so it does not add much.
- **The day**: a meal, a breath, the tape a finger higher than last month. Repeats within five minutes can't show it, and don't
  make it smaller. It always counts in full, also for somebody whose two tries are always the same.

`error² = day² + hand² × what is left`. Two values differ by more than the error when they are further apart than
`1.96 × √(error₁² + error₂²)`. When nothing has changed, 19 of 20 pairs are closer than that. For two single tries it comes to 2.8 times
the error, the usual "smallest detectable change". One pair in 20 is still further apart by chance.

A value from the long form counts as one try, and so does one that was corrected there. An old value is as good as a new one.

### The hand: your own, or a general figure

**Your own** counts from 10 repeats on, left and right together, and of those the latest 20. A second try is one repeat, a
third another. That is about 5 months of rounds for the waist and for what has two sides, and 9 for the neck, chest and hips. With 10, the spread is known to about a quarter; with
fewer it would be luck. It can be smaller or larger than the general figure. It is somewhat too small: whoever has just read 84.2 is
not free of it a minute later. That is one more reason why the day always counts.

**The general figures**, in cm, until then:

| Spot | Hand | Day | Two single tries have to differ by more than | Two rounds, twice each |
|---|---|---|---|---|
| Waist | 1.9 (1) | 0.9 (2) | 5.8 | 4.5 |
| Hips | 1.0 (1) | 0.5 (3) | 3.1 | 2.4 |
| Neck | 0.6 (1) | 0.3 (3) | 1.9 | 1.4 |
| Thigh | 1.6 (4) | 0.5 (3) | 4.6 | 3.4 |
| Calf | 1.1 (4) | 0.4 (3) | 3.2 | 2.4 |
| Upper arm, relaxed and flexed | 1.1 (5) | 0.4 (3) | 3.2 | 2.4 |
| Forearm, wrist, ankle | 0.6 (5) | 0.3 (3) | 1.9 | 1.4 |
| Chest, shoulders, abdomen | 1.9 (5) | 0.9 (5) | 5.8 | 4.5 |

1. **Measured.** 41 women at home, each spot in duplicate, to the nearest half inch, technical error between the two: waist 0.76 in, hips 0.38 in, neck 0.24 in. In a
   laboratory with somebody watching, the same women had 0.29, 0.25 and 0.15 in
   ([Barrios 2016](https://pmc.ncbi.nlm.nih.gov/articles/PMC4855335), table 2). These are two tries of one occasion, so they are
   the hand alone.
2. **Worked out.** Trained women had 75.1 cm in the morning, fasted, and 76.4 cm later the same day. Two such conditions are 1.3 cm
   apart, which is a standard deviation of 0.9. The same study found the change over the day in arms, hips, thigh and
   calf smaller than the error of measuring
   ([standardised or not, trained females](https://www.cambridge.org/core/journals/british-journal-of-nutrition/article/impact-of-standardised-v-nonstandardised-pretest-guidelines-on-surface-anthropometric-assessment-in-trained-females/8DA9018E40BE11DB1FBC6CA272E0AE98);
   we only had its summary).
3. **Our estimate**: about half of the hand, or less. No study with figures for one person over several days was found.
4. **Worked out.** 39 men measured their own legs at a hospital and again at home one or two days later: 0.8 to 2.7 cm
   ([Larsen 2025](https://pmc.ncbi.nlm.nih.gov/articles/PMC11884415), table 3). The thigh is the average of the four figures above
   the knee (1.65), the calf that of the two 10 cm below it (1.2), each without the day. The places 20 cm below the knee
   (2.7 and 2.4) are left out, since that is well below the thickest part. They measured at a fixed distance from
   the knee and not at the thickest part, so this is near, not exact.
5. **Our estimate.** No figures for self-measured arms, chest or shoulders were found. The arm is taken as the calf, forearm, wrist and
   ankle as the neck, chest, shoulders and abdomen as the waist, which breathing moves as well.

For comparison: a review of nine studies has 0.7 to 9.2 cm as the smallest change that can be told, for a waist measured twice by
the same person, against our 5.8 for two single tries
([Verweij 2013](https://www.cambridge.org/core/journals/public-health-nutrition/article/measurement-error-of-waist-circumference-gaps-in-knowledge/A92F39494EFCF5CE236AE42B9B229302),
from its summary). And arms grew by 0.4 to 1.5 cm in 10 to 12 weeks of training, measured by a technician
([review](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC7787222/)). With the general figures that is never enough to be seen on an
arm, and with a steady hand of one's own the upper end is. That is what a tape can do.

### Where nobody knows the error

Body fat, the pulse and one's own fields: the app names the value before and nothing else, and the chart has no band. Blood pressure
has only its latest reading. What a scale works out has a rule of its own, from how far the weigh-ins scatter
([SCALE.md](SCALE.md#is-it-a-change)): in Stats, and in `scale` of `get_measurements`. *From your scale* under *Body measurements* still shows a plain
difference over a month (#587 changes that next).

### Where a change can appear

| Place | What it does |
|---|---|
| *Body measurements*, under the latest value | The three answers above |
| Its chart | The band, and one line that says what it is and where the figure is from |
| `get_measurements`, for AI assistants | `beyond_error` with each difference (`true`, `false`, or `null` where nobody knows), the error itself, and what to say in each case |
| The guided round, the history, the journal, the CSV export, Stats, Home, *Tools* | Values and dates, no change |
| Reminders | When something is due, never a value |

## How it is kept

| What | Where |
|---|---|
| The value that counts | The day's entry in `measurements`, as if it was typed in the form |
| The single tries, what was picked and skipped | `measureRounds`, by day |
| The picture's reference and the note | `measureSpots`, by spot; the later edit of a spot wins |
| The picture itself | With all photos, by its hash (`core/media-refs.ts`); the sweep keeps it while a spot names it |

**An app that is not updated yet** builds every day anew from the fields it knows, each time it saves on this screen, and the
later edit wins. A new field in an entry would so be gone from all days (`test/measure-round.test.ts` runs the code of v1.6.1 over
newer data to show it). Therefore:

- The tries are in a map of their own, and so are the pictures and notes. Such an app leaves both alone.
- The flexed arms are kept as *custom* fields with fixed ids (`other:upperArmFlexedLeft`, `...Right`), which it keeps, shows and
  can be reminded of. This app shows them as built-in ones. The relaxed arm keeps its key, `upperArmLeft`.
- A custom field has an empty row in every day; these two get theirs with a reading. They turn up by themselves, and the rows would
  mark every old day as edited, over what another device corrected there.
- A value that was corrected in the form no longer fits its tries. Then the value counts and the tries don't (`triesOf`).

**A number from somewhere else**, such as a tape with Bluetooth, goes in where the field's does: `take(cm)` in `MeasureRound.tsx`.
Nothing kept says that a number was typed.
