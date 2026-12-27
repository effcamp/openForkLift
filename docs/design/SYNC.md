# How the profile is synced

The app keeps the whole profile on the device and works without a connection. The server keeps the same profile as
records in Postgres. Each device sends the records it edited and hears what the others did, with
[one call](#the-one-call), `sync.exchange` (#502). There is one owner per server.

Food is not synced this way: the app asks the server for it, and keeps only the writes that wait for a connection
([below](#food-that-waits)). Random orders of edits check all of this from the outside: [SYNC_SIMULATOR.md](SYNC_SIMULATOR.md).

## In short

**What a device has.** One save, always written whole:

| Part | What it is |
|---|---|
| The copy | Everything the app shows, the running workout included |
| `confirmed` | For each record, the time of the edit the server last confirmed. Deleted records keep their entry. No data |
| `pending` | The records edited here and not confirmed yet: which, when, and whether it was deleted. No data |
| The rest | The account, the server, how far this device has read (`cursor`), and what was kept at a sign-out |

**The one rule: the later edit wins**, for each record. The server compares the two times, in one function (`weigh` in
`src/packages/db/sync.ts`):

| The time of an edit is | Then |
|---|---|
| later than the server's | it is written |
| the same | it is the same edit, sent again: nothing happens |
| earlier | the server's stays, and is always in the answer, whatever the device had read |

- A new edit gets a later time than the edit it was made on, also when the phone's clock is behind. So sending twice is harmless.
- A deletion is an edit like any other. **A record that is missing is never a deletion.**
- A record's place in its list has a time of its own (`movedAt`) and is weighed apart: a list put in another order never
  wins over an edit of what is in it, or the other way round.
- `at: 0` is a record nobody edited, such as what a device had before it ever synced. It is written where the server has nothing, and loses to
  whatever it has.
- The fields of a record are not merged.

**What happens when…**

| Case | What happens |
|---|---|
| no connection | Edits wait in `pending`. The next call sends them, with the time they were made |
| no answer came | The next call sends the same again |
| edited here and elsewhere | The later edit stays. If yours lost, it is kept under Settings, Data & backup, and that is said |
| the app is stopped at any moment | The save from before or the new one is there, never half of one |
| kg and lb are switched | Only [the server](#switching-kg-and-lb) does it, all at once. It takes a connection |
| the server was put back to a backup | The devices [send what it lost](#a-server-put-back), and the app says how many changes that were |
| somebody signs in | The account's profile stays as it is. ["Add them"](#signing-in) adds what only this device has |
| somebody signs out with changes unsent | The whole save is [kept for that account](#signing-out) and goes on at its next sign-in |
| a backup is imported, or everything reset | They are [edits of now](#backups-and-reset-everything) |
| a record cannot be read | It is set aside, and the server's comes back. It is never sent as a deletion |
| the storage is full | The last save stays. The phone goes on in memory and says so; a browser stops and says what to do |
| a second browser tab | Only one tab runs the app (`lib/one-tab.ts`). The other offers *Use it here* |
| an app or a server is too old | They tell each other by [the contract's number](../API_CONTRACT.md). The app waits, with its edits, until it is updated |
| a phone comes straight from an old version | [Its unsent edits go along](#a-save-of-an-earlier-version), or the old copy is kept and that is said |

**Known limits**

- A device with unsent edits that slept through two unit switches, one of them with only the label, goes by the last one.
- After a restore, with one of the lost switches having changed only the label, a number can be off by the factor between kg and lb.
- An edit made between a change of the phone's clock and the next answer of the server has a time that is off by as much. It may lose to
  one it should have won from, and is kept aside then.
- On a phone with a full disk that is then killed, what was logged since the last good save is lost.
- Over plain http a browser has no lock for its tabs: the last one to save wins.

## The records

What is synced is declared once, in `src/packages/core/synced.ts`. `src/packages/db/records.ts` makes the document into records by it, and back; the app uses the same code.

| Kind | From the document | Id | Table |
|---|---|---|---|
| workout | `workouts[]` | its `id` | `gym.workouts` (+ `date`, `exercise_ids`) |
| routine | `routines[]` | its `id` | `gym.routines` |
| exercise | `customEx[]` | its `id` | `gym.exercises` |
| weigh_in | each reading of `bodyweight[]` | its `id` | `gym.weigh_ins` (+ `date`, `weight`) |
| measurement | `measurements[]` | its `id` | `gym.measurements` (+ `date`) |
| gym_card | `gymCards[]` | its `id` | `gym.gym_cards` |
| equipment_profile | `equipProfiles[]` | its `id` | `gym.equipment_profiles` |
| programme | `programmes{}` | the key | `gym.programmes` |
| day_form | `dayForm{}` | the date | `gym.day_forms` (+ `date`) |
| day_note | `dayNotes{}` | the date | `core.day_notes` (+ `date`, `tag`) |
| map_entry | each key of the other maps, and each item of a list without a table of its own | `<map>:<key>` | `gym.map_entries` (+ `map`, `key`) |
| setting | every other top-level key | the key | `gym.settings` |

Every table has `data` (the record as the app knows it) and beside it: `edited_at` and `moved_at` (ms, on the server's clock; empty when never), `ord` (its place in the
list), `unit` (what the weights in `data` are in), `deleted_at` (a tombstone, kept so that every device hears of it) and `seq`, its place in
`core.change_seq`, which each write moves and by which a device asks for what is new.
The running workout (`active`) is no record: it stays on the device until it is finished.

### Adding something

A new list, map or setting takes two places: a line in `src/packages/core/synced.ts` and its type in `core/model.ts`.

```ts
injuries:  { list: true, token: 'workouts' },  // items { id, ... }, in the order the app keeps them
exMoods:   { map: true, token: 'none' },       // values by key
restSound: { setting: 'bell' },                // one value, 'bell' until somebody chooses another
```

From that line follow the records, the empty profile and its defaults, the basic checks (`lib/saved-data.ts`), the order of the list,
what a backup or a sign-in brings along, and what an API token may read (`token`, which a list or a map has to say).
`store/declared.test.jsx` proves it with a made-up list.

- A list is kept in `gym.map_entries`: no migration, and an older app leaves it alone.
- After an update that declares something new, the app reads everything once (`knows` in the save).
- A default is not a choice: a setting is not sent until somebody changes it.
- With a weight in it, it needs a line in `core/units.ts`. `units.full-profile.test.ts` fails until somebody has looked.
- A shape that is to be checked further goes in `lib/saved-data.ts`.

### Weigh-ins

**Each reading is a record, by an id that never changes.** A day in the profile, `{ d, w, t, ins }`, is worked out from its readings
(`core/weigh-ins.ts` `dayFrom`) and kept nowhere: its weight is the one that the *Daily value* setting picks. So two readings of one day from
two devices both stay, and a correction, also to another day, is an edit of the same record.

- On a reading is all that a scale gave with it: what it measured and when (`seen`), which stays when somebody corrects the weight, and the values of
  the body (`body`). What the health hub says without a weigh-in is in `bodyComp`.
- A deleted one leaves its moment and weight in `weighInsGone`, so that no copy of it comes back from Health Connect or an import.
- A script that writes a day with another weight corrects the reading that weight came from (`withDayEdits`).
- Two measurements of one day are shown as one, and become one when the day is edited (`onePerDay`).

Up to v0.71 the day was the record. The ids of those readings are worked out from the day and the id a reading had in it (`core/reading-ids.ts`), so
the server and each phone come to the same one: `k3x9a` of a day is `2026-10-28.k3x9a`, a day without readings `2026-10-28.0`. The server did it in a
migration (`packages/db/weigh-in-ids.ts`), and keeps the rows as they were in `core.record_moves`. The app does it for old saves and old backup files (`store/profile/fixed-ids.ts`).

## The one call

`sync.exchange { unit, since, limit, edits, start, read }`: the edits go in, and all that was written since the cursor comes back. All of it
is done or nothing. `src/apps/client/store/simulator/newer.js` is a whole device that does it, in some 120 lines, without storage or screens.

An **edit** is a record as the device has it: `{ kind, id, at, data, deleted?, ord?, movedAt? }`, whole, with both times. At most 500 in a call.

The **answer**:

| Field | Says |
|---|---|
| `records` | What was written since `since`, oldest first, and each sent record that is something else here. Whole, with their times, the weights in the profile's unit. What the device just sent is not said back |
| `cursor`, `more` | Where to ask from next, and whether there is more |
| `written` | How many of the edits were written |
| `refused` | `{ kind, id, error }` for each edit that was not weighed. The others go in without it |
| `unit` | The profile's unit and its last switch, `{ unit, convert, at, seq }`. Null while the server has no profile |
| `start`, `read` | What to send as `start` and `read` the next time |
| `putBackTo` | Not null: the server was put back to a backup since. `records` start from the first one then |
| `now` | The server's clock |

- **Clocks.** Every answer says the server's time, and the device stamps its edits by that. An edit more than 10 seconds in the server's future is refused (`AHEAD`).
- **The other unit.** While the profile is not in the `unit` the device says, nothing is written and nothing is refused.
- **Two at once** take turns: every write of records holds the profile's lock until it is committed. So records are committed in the order of their `seq`, and a device that saw one has seen
  every one before it. Anything that writes a record has to take that lock first (`lockProfile`).
- A migration that writes records anew has to note a start of its own first (`noteStartIn`), or an older backup under the newer version seems to have all that a device read.

### What the app does

In `store/profile/exchange.ts`; `lib/edit-list.ts` keeps the times. One call at a time: a second and a half after an edit, when the app opens or comes back, when the connection returns, and every half minute.

**An edit is written down when it is made.** `update()` compares the copy from before with the one after it and puts what differs in `pending`. Its time is `max(now, at + 1)`, where `at` is the time the
device has for the record. Another order gives a new `movedAt` to each item whose `ord` changes, and leaves `at` alone.
What is no edit leaves the lists alone: what an answer brings, a unit switch, mending a broken record. Under test each save is checked for a change that nobody wrote down (`save-check.ts`).

**With an answer, in this order.** Another order loses data. All of it is saved together at the end.

1. **Confirm** what was in the call, was not refused and was not edited since; only when the answer's `unit` is the one that was sent.
2. **`putBackTo` is not null**: everything the device has waits again, deletions too, each with the time it has.
3. **`unit.at` is earlier than the last switch the device heard of**: that switch was lost with the backup. Take nothing of this answer. Ask for the switch again
   with its own `at`, and go on from `since: 0`.
4. **The unit is another than that of the copy**: convert the copy, the running workout included, or with `convert` false only its label. Every time stays. The records of the answer are in the new unit already.
5. **Take each record**, unless what waits here is later: what is in it by `at`, its place by `movedAt`. What was edited here and lost is set aside before it is written over (`keepLost`).
6. **Refused edits.** `AHEAD`: the clock was wrong, so the edit gets the server's `now`, or one more than the time the record had before. Any other refusal would come again: it is set aside, and that is said.
7. **Take `cursor`, `start` and `read`.**
8. **Call again** when there is `more`, or something still waits.

When two devices log a workout at once, both get the same place in the list. Every device then orders the two by their ids, and nothing is sent for it.

### Switching kg and lb

`sync.switchUnit { unit, convert }` puts the whole profile in `unit`, in one transaction (`switchUnit`). With `convert` each number becomes what core's
`convertStateUnit` makes of it, on the server as in the app; without it all get the new label and no number changes. Converting is no edit: the times stay, so an edit that
waits on a phone wins or loses as before. In that unit already, the call changes nothing and tells the switch that was, so a device that got no answer asks again.

The app (`store/profile/unit.ts`) syncs, asks, and syncs again: it takes its own switch over from the answer like any other device (step 4), and converts nothing before that. Without a connection it says that one is needed. A
device without a server switches by itself. A backup and a reset choose no unit: they are put in the one that is here.

- `at` is for a switch the server lost when it was put back. It is made with that time, unless a later one is there.
- An assistant (`writeDiff`) writes over the revision it read, and a switch moves that, so its write from before gets a 409. In a profile that may have been switched the MCP tools refuse a weight without a `unit`.
- An app from before v1.0 switched by itself and could stop halfway. A record it left in the other unit is converted whenever it is told, and with the next switch (`timedRecords`, `tellAgain`).

### A server put back

The server notes each start and how far its records went by then (`noteStart`, `core.server_starts`). A device says the last start it heard of and the highest `seq` it was told of (`read`). When that
start is missing, or a later one began before `read`, the database was put back to an earlier copy (`serverStart`).

Then everything the device has is offered again with the times it has. The server takes what it lost, deletions included, and what was written after the restore is later, so it stays.
The app counts what was taken (`back`) and says so once it is all there. A sign-out with nothing to send asks the server once more first, since the copy may be the only one left.

## On the device

### One save

All that a restart has to know is one save (`store/profile/save.ts`), written whole at every change. On the phone it is the file `forklift-save.json`: the app's own plugin (`SaveFile.java`) writes it beside
the old one, forces it to the disk and renames it. In a browser it is the localStorage key `forklift.save`. The token is in the phone's secure storage.

- **What changes together is changed before the next `await`**, so that it is in one save. With 900 workouts a save takes 17 ms of the page's time.
- **Taps from outside the app** (the notification, the widget) wait in a queue on the phone until they are in a save, which says which it has (`taken`; `lib/waiting-taps.ts`). One whose workout has ended goes into the saved workout,
  or is set aside (`lib/late-taps.ts`).
- **No room**: the last save stays, and every change tries again (`unsaved`). The phone says so on every screen, and a browser stops (`NoRoom.tsx`).
- **A save that cannot be read**: the phone does not start on an empty copy, says so and tries again. One that is no save is set aside as text.
- **What is set aside** is in the WebView's storage, which reaches the disk later. So the phone's save has it as well for a minute (`lately`).

### A save of an earlier version

`store/profile/before.ts` reads it, once. Its workouts, routines and all else are the copy. What differs is how much it says of what was not sent:

| From | What becomes of it |
|---|---|
| v1.0 and later | It is this save |
| v0.70 to v0.71.4 | The two lists stay as they are. An edit of a day of weigh-ins becomes one of each reading that was touched. A whole day that was deleted and not sent may be back, and that is said |
| v0.65.1 to v0.69 | The edits that waited, and the deletions, keep the time that version noted, and a new order gets that of the copy. All else goes with `at: 0`, so the server's stands. Days of weigh-ins as above |
| v0.65.0 and before | The same, when what it knew is of the same moment as the copy. If not, all goes with `at: 0`: where the server has another version that one stands, and this one is set aside, and that is said |

- Up to v0.65.0 the phone had a second copy in a file. When that is later than the other one, or nothing says whose it is, it is kept, and Settings offers to save it as a backup file.
- None of them knew the server's times, so such a copy says itself that it was in step once (`met`). Taken for one that never synced, it would be added to the account anew.
  Until all was read once, an edit of it is later than its last change, also by a clock that was put back meanwhile.
- The old save stays where it is until the new one is saved (`dropOld`).
- `store/old-saves.test.jsx` opens saves that v0.61.1 to v0.71.4 wrote, with edits waiting and a running workout, and stops the app at every write.
- Backup files of every version can be opened.

### Signing in

The account's profile takes the place of the copy that is here, and what only this device has is added to it, or not (`store/profile/adopting.ts`, `adding.ts`). No two profiles are merged.

- **"Add them"**: what only this device has is an edit of now. What both have stays as the account has it; this device's version is set aside, and that is said. A record that was deleted in the account comes back.
- **"Keep profile as is"** keeps the whole copy on the device. It can be saved as a backup file.
- Numbers are converted into the account's unit, never relabelled (#470). A profile with nothing in it takes all of this device's, and nobody is asked.
- What was edited after the sign-in began is the account's own edit, whatever the answer (`since.ts`).
- **The same account back** on a copy that has its lists: nothing to ask, it goes on. At another address it is the same server moved: all is read again, and all is offered again (`atAddress`).
- The answer and what follows from it are one save.

**A token that cannot be read is no refusal**: the phone's secure storage can be slow or locked. That counts as no connection. Only a server that refused a token, or a phone that has none, asks for the password.

### Signing out

A sign-out sends first what waits. With nothing left, the copy goes, but for a workout that runs. Otherwise the whole save is kept under its server and account (#451, `kept.ts`), and the next sign-in as that
account on that server goes on from it (`goOn`): what waits goes out with its own time. Signed in to the same account at another address, Settings asks whether the server has moved (`takeKept`).

### Backups and "Reset everything"

Both are an edit of now of each record they change (`store/profile/backups.ts`), with or without a connection.

- **"Merge them in"** adds what the backup has and the profile has not. What both have stays, and the backup's version is set aside where a person made it. When the server could not be asked first, what is
  added has `at: 0`, so what only the server knows stands; the lists keep the time of the import (`brought`), and the backup's version is set aside then.
- **"Replace"** also deletes what is here and not in the backup: only what was here as the question came.
- **"Reset everything"** means also what this device has not heard of: what comes in with an earlier time is reset as well (`wipeOlder`), until the server was read to its end once.
- The running workout goes on. Food is in the file and is not brought back.

### Food that waits

The diary, the pantry, and notes and pictures each have a list of what did not reach the server yet (`lib/food-outbox.ts`, `food-pantry.ts`, `food-details.ts`), in localStorage. A write leaves its list only when the server took
it or refused it for good (400, 404, 422). A change to the diary is sent with its age (`agoMs`), and the later change of an entry stays.

- **Each account has lists of its own** (`lib/food-waiting.ts`), and they are sent only while it is signed in. Signed out, they wait for its next sign-in.
- They count: Settings does not say "All synced", and a sign-out sends them first, or says that they did not go.
- What a guest logged goes with the answer at the sign-in: sent with "Add them", set aside with "Keep profile as is".
- Up to v0.71.2 the lists did not say whose they are. They go to the account the device is of (`claimFood`); with nobody signed in they are set aside at the next sign-in.

## On the server

All of it is `src/packages/db/sync.ts`; `services/api` checks who asks and hands it on.

- **The server's own readers** (reminders, the nudge check, the media store) use the profile in memory (`services/api/records.ts` `cachedProfile`): brought up to date after every write, and read whole every ten minutes.
- **An API token or assistant** reads the document (`loadProfile`) with a `rev`, and its write goes in as the records that differ (`writeDiff`), by the rule of every edit. Of two writes over one `rev` the second gets a 409 (#192). The `rev` is read under the
  lock (`settledCursor`), because `core.change_seq` moves before a write commits.
- **Food** reads the body weight, the day note and the workouts from these records (`packages/db/body.ts`, `training.ts`). Which of the coming days are training days it takes from the profile in memory, by the app's own rules (`packages/core/training-days.ts`).
- **Check-ins** once held `sore` and `stress`, where 5 was bad, and now `fresh` and `calm`. `newDayForm` turns an old one as it is written.
- **A server from before the records** (openGym's own, or ForkLift before 0.1.0) kept the profile in `state-<uid>.json`. That is not taken in any more ([UPGRADING.md](../UPGRADING.md)): the server leaves the file, and says so in its log while it has no profile.

## Where the code is

`store/useStore.ts` is the store the app imports. What its actions do is in `store/profile/`, one file per job, as plain functions that take the store's context (`context.ts`).

| Job | File |
|---|---|
| The empty profile and its defaults | `defaults.ts` |
| A change: an edit, an edited past workout | `edits.ts` (its draft in `draft.ts`) |
| The one save, and what is in it | `save.ts` (`types.ts`, `shapes.ts`) |
| Changing the copy, and when that is sent | `saving.ts` |
| Reading the save at the start, and data that cannot be read | `loading.ts`, `set-aside.ts` |
| The save of an earlier version | `before.ts`, `fixed-ids.ts` |
| The sync: the call, and taking its answer | `exchange.ts` |
| Where this copy stands with the server | `records.ts` (its lists in `lib/edit-list.ts`) |
| Switching kg and lb | `unit.ts` (asking), `exchange.ts` (taking it over), `in-unit.ts` (another copy) |
| When to ask the server again, and what is still owed to it | `checks.ts`, `owed.ts` |
| The start: a paired phone, an unpaired one, a browser, the demo | `boot.ts`, `start.ts` |
| Signing in, and what becomes of the data already here | `signing-in.ts`, `adoption.ts`, `adopting.ts`, `adding.ts`, `since.ts` |
| Signing out, and changes kept for an account that left | `leaving.ts`, `kept.ts` |
| Backups, importing one, resetting everything | `backups.ts` |
| What the screens say about the connection | `connection.ts` |
| Who is signed in where: an answer for one this device has left is dropped | `session.ts` |
| The check of each save, in tests | `save-check.ts` |
| The tour's sandbox | `tour.ts` |
