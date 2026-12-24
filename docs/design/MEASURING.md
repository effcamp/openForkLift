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
  one of the three counts. *Once is enough* and *Keep the average* go on without. 1 cm is a guess to start from.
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
