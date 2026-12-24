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
([SCALE.md](SCALE.md#is-it-a-change)): in Stats, and in `scale` of `get_measurements`. *From your scale* under *Body measurements* is a row
that leads to that page, so these numbers are in one place.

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

**A number from somewhere else**, such as the tape with a button, goes in where the field's does: `take(cm)` in `MeasureRound.tsx`.
Nothing kept says whether a number was typed.

## The tape with a button

A spot offers *Use a Bluetooth tape* on Android 12 and later. It reads one tape, the RENPHO RF-BMF01, without RENPHO's app.

**None of this has met a real tape yet.** It was built on 2026-12-24 from what four people wrote down about theirs, and #552 stays
open until it has been tried. What only one of them saw is in [a list below](#not-proven).

| Part | Where | Job |
|---|---|---|
| `tape.ts` | `packages/core` | Which press is a value |
| `useTape.ts`, `SpotTape.tsx` | `apps/client`, `store/`, `components/` | On and off, what it shows, the round's side of a press |
| `TapeReader.java` | `apps/android`, `scale/` | The messages |
| `TapeSession.java`, `TapeTrace.java` | | Looking, connecting, giving up, and *Copy the tape's details* |
| `ScalePlugin.java`, `AndroidScaleRadio.java`, `ScanStarts.java` | | Shared with [the scale](SCALE.md): the permission, whether Bluetooth is on, the phone's Bluetooth, how often the app may look |

### What a press does

The length shows large at the top, since the phone lies on a table. The tape's button takes it as a try, by the rules of a typed
one, with a short tone and a buzz, and the round goes on by itself. The field stays, and typing works beside it.

Nobody looks at the phone while pressing, so a press that may not be meant is not taken, and the screen says why:

| Press | Why not | Way on |
|---|---|---|
| The tape has not moved by 2 cm since the last value | A second press on the same place, or for the spot before when the round has gone on | Take it off, or tap *Take 84.2 cm* |
| At 0, or at the 2.2 cm of the hook | The button was held: that sets the tape to zero | |
| Any, after the tape was set to zero while pulled out | Every number is too small from there on | Let it in all the way and zero it again, or tap *It was all the way in* |
| It measures straight | A length, not around you: without the hook's 2.2 cm | Hold M |
| The very first thing heard on a connection | It may be an old press told again | Press again, or tap *Take* |
| Under 10 or over 250 cm | As for a typed number | |
| The spot has its value, a number is typed and not saved, or a sheet is open | It would be a second one, or for something else | *Measure again*, *Save* |

- **A value taken by mistake** goes back with the cross on it. When it was the last one of its spot, the next screen has *Undo*, which
  leads back to that spot with the tries before.
- **Gone for less than 5 seconds**, the tape still counts as not moved when it is connected again. After that it may have been off.
- **Set to zero while pulled out** is seen by the length going from more than 5 cm to 0 less than 1.5 seconds before the tape says it was
  set. Let in by hand, it is at 0 for longer than that before the button was held long enough. It is remembered while the app is open, also when the
  button is pressed again at 0, since nothing tells whether the tape was let in before that. Less than 5 cm, or done while the tape was asleep, it can't be
  seen, so the words of every zeroing say what to look for.
- 2 cm, 5 seconds and 1.5 seconds are guesses to start from.

### When it looks, and when it stops

- Only after the button on a spot, for this round. Nothing remembers the tape. A device is taken for one by its name (`ES-Tape`) or its maker's data, and let go,
  for the rest of the round, when it doesn't have the tape's service.
- **Asleep is normal**: the tape ends the connection after 10 to 45 seconds. The screen says so, and it is connected again as soon as it is
  switched on. For the first ten seconds the phone calls it without searching, which costs none of Android's few searches. Tries are saved when they are taken, so nothing hangs on the connection.
- **The scale waits while the tape is on** and is listened to again when the last spot is done, the round is left, *Without the tape* is tapped, or the app was
  closed: nothing of the tape is kept anywhere. A round that is typed leaves the scale as it is.
- **It ends by itself** after three minutes in which the length did not change, and when the app was away for more than two. So a round left
  open does not keep the scale waiting the next morning.
- Android allows an app five searches started in half a minute. The scale and the tape are counted together, and the tape leaves the
  scale two of them, or one right after it is switched on, so the scale can start at once.

### The tape's messages

It connects without pairing and needs nothing written to it. Service `0783b03e-8535-b5a0-7140-a304d2495cb7`, and all of it comes as
notifications of `...5cb8`: lines of 20 letters, about ten a second.

    *08420;00000;0001PM\n

| Letters | Meaning |
|---|---|
| `08420` | The length in 1/100 cm: 84.2 cm. Always metric, whatever the display shows |
| `00000`, `000` | Always zero so far |
| `1` | 1: around something, and the hook is in the length already. 0: straight |
| `P` | `S` for a press of the button, about four messages in a row |
| `M` | The display: `M` cm, `I` inches. Nothing depends on it |

Twenty zero bytes mean nothing. Whatever is not exactly this is no value. It is kept as it came in *Copy the tape's details*, and when nothing else comes
the screen says to type.

Written down by [DUC750](https://github.com/DUC750/renpho-tape-ble),
[akunopaka](https://github.com/akunopaka/smart-e-tape-measure-web-bluetooth/blob/main/docs/protocol.md),
[Keel](https://github.com/Jerrys-modz/Keel/blob/main/docs/protocol/rf-bmf01.md) and
[ha-renpho-smart-tape](https://github.com/lapelotanodobla/ha-renpho-smart-tape/blob/main/PROTOCOL.md), all MIT, one tape each. The code is ours; some recorded
messages are in its tests ([licenses/renpho-tape.md](../../licenses/renpho-tape.md)).

### Not proven

All four agree on the service, the length in 1/100 cm and `S` for the button. The rest:

| What | Who says it |
|---|---|
| The digit before `P` or `S` is the mode | Only ha-renpho-smart-tape, with captures. Two others only ever saw `0`, and DUC750 only `1`, without a meaning. If it is wrong, the round says "straight" and takes nothing |
| The hook is in the length | Only ha-renpho-smart-tape: 27.8 became 30.0 cm, so 2.2. The manual says 2.1 |
| Holding the button sets it to zero and sends `S` at 0 | Only ha-renpho-smart-tape, and only measuring straight. Around, it may be another number |
| Holding M switches between straight and around | Only ha-renpho-smart-tape, from the manual and a capture |
| About four `S` for a press | ha-renpho-smart-tape and akunopaka, who also saw them go on for 1.1 seconds. Keel and DUC750 say 0.4 seconds. ForkLift counts one press until another message comes in between, or 1.5 seconds pass |
| Ten messages a second, also while it lies still | DUC750 and the captures of ha-renpho-smart-tape. Keel says it is silent while it lies still. Both work here |
| When it ends the connection | Keel: 20 to 45 seconds. akunopaka: after a short idle time. DUC750: after each measurement. One capture went on for more than a minute and a half |
| Its name | `ES-Tape` from three, `ES_TAPE` from a forum post. Both are taken |
| The inch display changes only the display | Three of them, with one or two lengths each |
| What the zeros are for, the battery, what it can be told | Nobody knows. ForkLift writes nothing to it |
| Whether the press that wakes it is sent, and whether it repeats the last one when it connects | Nobody looked. So the first thing heard is asked about |
| How long a zero set by hand lasts | Nobody knows |
