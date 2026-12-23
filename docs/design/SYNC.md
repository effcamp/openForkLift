# How the profile is synced

The app keeps the profile as one document on the device and works without a connection. The server keeps
the same profile as records in Postgres, and devices exchange only the records that changed, with
[one call](#the-one-call), the tRPC procedure `sync.exchange` (#502). One owner per server, so no table has a user
column. The apps from before it use `sync.push` and `sync.pull`, which stay until no phone can have one of those any more.

The tables are Drizzle's (`src/packages/db/schema.ts`): `gym` holds the training profile, `core` what
belongs to no single domain (the day note, the owner, the sessions, the sequence every synced write takes
its place from). Food has its own schema, `nutrition`, and is not synced this way: the app asks for it
and keeps only the writes that wait for a connection ([below](#food-that-waits)). A
write leaves its list only when the server took it or refused it for good (400, 404, 422). A change to the diary that
waited is sent with its age (`agoMs`), and the server keeps the entry's last change made, by its own clock.

Random orders of edits check all of this from the outside: [SYNC_SIMULATOR.md](SYNC_SIMULATOR.md).

## The records

Which field of the profile is what is declared once, in `src/packages/core/synced.ts` ([Adding something](#adding-something)).
What the document becomes by that (`src/packages/db/records.ts`, which the app uses as well):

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
| map_entry | each key of `exWeights`, `plates`, `loadKind` and the other keyed maps, and each item of a list without a table of its own | `<map>:<key>` | `gym.map_entries` (+ `map`, `key`) |
| setting | every other top-level key | the key | `gym.settings` |

The running workout (`active`) stays on the device until it is finished. Sets stay inside the
workout's `data`. Every table has the same bookkeeping: `version` (the record's own write
count, which a device sends back as the version it last saw), `seq` (from `core.change_seq`, so a
device asks for everything past the `seq` it has), `ord` (the item's place in its list; none for a weigh-in or a measurement, which go by their day),
`updated_at`, `deleted_at` (a tombstone, kept so the deletion reaches every device) and `data`
(the record as the app knows it), `unit` (kg or lb: what the weights in `data` are in), and `edited_at`
(when the device made the last edit, ms; empty for a record from the import) and `moved_at` (when it was last given another
place, ms; empty for a record not moved since that is kept). The lifted columns are rewritten from `data` on every write.

### Adding something

A new list, map or setting takes two places: a line in `src/packages/core/synced.ts` and its type in `core/model.ts`.

```ts
injuries:  { list: true, token: 'workouts' },  // items { id, ... }, in the order the app keeps them
exMoods:   { map: true, token: 'none' },       // values by key
restSound: { setting: 'bell' },                // one value, 'bell' until somebody chooses another
```

From that line follow the records and the document they make, the empty profile and its defaults (on the server as well, which is not
sent a default), the basic checks (`lib/saved-data.ts`), the order of the list, what a backup or a sign-in brings along, and
what an API token may read (`token`, which a list or a map has to say). `store/declared.test.jsx` proves it with a made-up list, and
`services/api/test/tokens.test.js` for a token.

- A list is kept in `gym.map_entries`, which has a place for each: no migration, and an older app leaves it alone.
- **After an update that declares something new the app reads everything once** (`knows` in the save): the version before may have
  passed over it, or taken a list for a map.
- With a weight in it, it needs a line in `core/units.ts`. `units.full-profile.test.ts` fails until somebody has looked.
- A shape that is to be checked further goes in `lib/saved-data.ts`.

### Weigh-ins

**Each reading is a record, by an id that never changes** (since step 8 of #502). A day in the profile, `{ d, w, t, ins }`, is worked out
from its readings (`core/weigh-ins.ts` `dayFrom`) and kept nowhere: its weight is the one that the *Daily value* setting picks, on the
phone, on the server and for an assistant alike. So two readings of one day from two devices or two sources both stay, and
a correction, also to another day, is an edit of the same record.

- On a reading is all that a scale gave with it: what it measured and when (`seen: { t, kg }`), which stays when somebody corrects the weight, and the
  values of the body (`body`, `core/body-values.ts`), their masses in kg. As records of their own, 1,000 weigh-ins with eight values
  would be 8,000 records. What the health hub says without a weigh-in is in `bodyComp`.
- **A deleted one leaves its moment and weight** in `weighInsGone`, by its id, so that no copy of it comes back from Health Connect or
  an import, also of a guest, who has no lists. The hub's own sample is known by its id as well (`lib/health-read.ts`).
- A token for body weight alone gets no `body`, and its write leaves it as it was (`services/api/tokens.ts`).
- A script that writes a day with another weight corrects the reading that weight came from (`withDayEdits` in `sync.ts`).
- **A measurement** has an id as well. Two of one day are shown as one, and become one when the day is edited (`onePerDay`).

**Up to v0.71 the day was the record**, named by its day and last edit (`<day>|<t>`), so a correction was a deletion and a new record. The
ids of those are worked out from the day and the id a reading had in it, and nothing else (`core/reading-ids.ts`), so the
server and each phone come to the same one by themselves:

| It was | It is |
|---|---|
| reading `k3x9a` of a day | `2026-10-28.k3x9a` |
| a day from before it had readings, or its reading `0` | `2026-10-28.0` |
| the same, where two of one day differ | `2026-10-28.0-<t>`, and both stay |
| a measurement `<day>\|<t>` | the same name, now in its `id` |

- **The server** does it once, as part of its migrations (`packages/db/weigh-in-ids.ts`; `core.record_moves` says that it did). A reading keeps the
  edit time of its day. Two copies of one reading become one, the one edited later. What was deleted leaves a tombstone for each
  reading, and a day that was deleted whole a note in `weighInsGone` by its name, since nothing of before said more to Health Connect. A day with a weight
  and no readings is a weigh-in. The rows as they were stay in `core.record_moves`, and nothing reads them. It is code and no SQL because the app runs the same.
- **A weigh-in without a time** (only those of before) comes first on its day. What the moment of typing tells depends on the zone it is read
  in, and every side has to come to one value. Beside another it gets a time when the app next edits the day.
- **The app** does it wherever a copy of then turns up: the save, a kept copy, the open question of a sign-in, a backup (`store/profile/fixed-ids.ts`). An
  edit of a day that waits becomes one of each of its readings. What was in a day that was deleted the lists do not say. So they
  remember the day (`days`), and what the server then tells of it, as it was last known here, is deleted.
- An app from before is of another [contract](../API_CONTRACT.md): it waits, with its edits, until it is updated.

## On the server (`src/packages/db/sync.ts`)

**Who wins is one rule, in one function (`weigh`): the later edit.** What is in a record and its place are weighed apart, by
`edited_at` and `moved_at`: a list put in another order never wins over an edit of what is in it, or the other way
round. The same time is the same edit, sent twice. An edit made on the version that is there gets a time later
than that one's (`onTop`). A conversion between kg and lb is no edit: both times stay. Every
way in goes by it: the one call, the changes below, and an assistant's write (`writeDiff`), which gives a new place, and its time,
only to what the assistant moved and to what has to make room for that.

An app from before the one call sends **changes**: `{ opId, kind, id, baseVersion, at, ord?, data?, deleted?, unit? }`, each made
on the version of the record it last saw (0 for a new one) at time `at`. Each change is its own
transaction:

- **On the current version** (or a record the server does not have): written. The record takes
  the next `version` and a new `seq`.
- **On an older version**: the later edit wins. A change made after the record's last edit
  (`at > edited_at`) is written; an older one comes back `kept` with the record as the server has it, and the device
  takes that. A record from the import has no edit time and loses to any edit. The fields of a record are not merged. A
  change on the current version never makes the record's edit time earlier than it was: it was made on top of that edit.
- **Only its place** (`timesIn`): these apps send the whole record also when it was only moved. When what is in it is what the
  server has, only the place is weighed. When the server has something else by then, nothing tells a move from an edit,
  and the whole record counts as edited. When only one of the two wins, the change comes back `kept`, with the record as it is then.
- **Whose clock**: `at` is on the server's clock. Every sync answer carries the server's `now`; the
  device keeps the offset to its own clock (`lib/sync-transport.ts` `clockOffset`, kept across restarts)
  and stamps its edits with the corrected time, and the server takes an `at` in its future as its
  own now. A phone whose clock is wrong cannot win or lose a conflict by it, and edits made offline
  keep the order they were made in (#92).
- **Converting is not an edit** (#322): the server switches kg and lb (below) and leaves every edit time as it was. A device that
  hears of it converts only what the server does not have, with the time that edit was made. Otherwise a correction made
  after the switch would be undone by a device that slept through both.
- **A check-in's answers, turned round once** (#487). A day used to hold `sore` and `stress`, where 5 was bad; it
  holds `fresh` and `calm` now, where 5 is good, like `sleep` and `energy`. The names changed with the meaning, so a value
  says itself whether it was turned, and doing it again changes nothing. Migration `0009` turns the stored days: a new
  `version` and `seq`, so every device pulls them, and the edit time as it was, so an answer still waiting on a phone wins
  or loses as before. An app that has not updated goes on sending the old names: `newDayForm` (`records.ts`) turns
  them as the change is written, so no old day gets back in. That app shows a turned day's sleep and energy only.
- **Every number says its unit** (#442). A change names the unit its weights are in, and the server does not
  write it once the profile is in the other one: it answers `invalid` with `OTHER_UNIT` and remembers nothing, and
  the device pulls the switch, converts and sends it again. So a workout logged in kg never lands in a profile
  in lb. Each record keeps the unit it was written in (`unit`), and a pull says it. Only an app from before #502 that switches by itself, or
  brings in a backup in the other unit, still leaves some in the old one for a while (it sends its unit first):
  whoever pulls such a record converts it, and sends it back. "Keep the numbers, change the label" (`unitSet.convert` false)
  puts every record in the new unit as it stands. A change without `unit`, from an older app, is taken to be in
  the profile's.
- **A default is not a choice**: a setting an update added starts at its default on each device
  (the store's `DEF`), and is not sent until somebody changes it. Before this, updating a phone switched back on what had been
  switched off elsewhere.
- **A deletion** leaves a tombstone, also of a record that was never there. Deleting what is already deleted only makes the time of the
  deletion later, with a new `seq`, so that every device knows the time to be later than.
- **A retry** (the same `opId`, kept in `core.sync_ops`) gets its first answer and writes nothing,
  so a device that lost the response can send its batch again. Sent twice at once, the second
  waits for the first and gets its answer (#192).
- **Two devices at once** take turns, one change at a time: each transaction holds the profile's lock
  (an advisory lock) until it is committed. So a record made on two devices at the same moment is a
  conflict like any other, and the later edit wins (#426).
- **Not a change** (unknown kind, no id, a `map_entry` id without `<map>:`) comes back `invalid`,
  and the rest of the batch goes ahead.

Such an app **pulls** with `changesSince(since)`: every record with `seq > since`, tombstones
included, oldest first, in pages (`more`), and the `cursor` to ask from next time. A pull takes no
lock, so it never waits for a write: a write takes its `seq` and is committed under the profile's lock, so
records are committed in the order of their `seq`, and a pull that saw one has seen every one before it.
Two writes that overlapped could be committed the other way round, and a pull in between then asked
from past the one it had not got (#426). So anything that writes a record must take that lock first. A
transaction left idle for 30 seconds is ended by Postgres (`openDb`), so a frozen process cannot keep it.

### Switching kg and lb

`sync.switchUnit { unit, convert }` puts the whole profile in `unit` (`switchUnit`, #502), for a device that asks. An app from before the one call
chooses a unit by pushing `unit` and `unitSet`, which stays allowed. One transaction, under the profile's lock:

1. `unit` and then `unitSet` (`{ at, convert }`) are written. `at` is the server's clock, and always later than that of
   the switch before.
2. With `convert`, each record whose numbers change is written with the ones core's `convertStateUnit` gives, the same
   function the app uses, so both get the same numbers (`units.ts`). Only the records still in the other unit: what a backup sent halfway
   left in the new one is not converted again. Without `convert`, no record is written and all get the new label.
3. Converting is no edit: `edited_at` stays, so an edit still waiting on a phone wins or loses as before.
4. A record that an old app had left in the unit the profile now goes back to was told converted until then (`sync.exchange`), and is now told as it
   stands. It gets a new `seq`, not a new `version` (`tellAgain`), so that the devices hear of it. The same when an old app
   switches by itself.

A failure leaves everything as it was. In the unit it names already, the call changes nothing and answers the switch that was, so a
device that got no answer asks again. A record that cannot be read stays as it is, in the unit it says.

`at` is for a switch made without asking: one the server lost when it was put back to a backup ([below](#the-one-call)), or, by an app up to v0.71, a backup or a reset that
chose the unit on a device. It is made with that time, unless a later one is there.

**What a device is told.** The answer has `unit`, `convert`, `seq` and `at` (when it was switched), and `start`, `putBackTo` and `now` as a push has. The
numbers come with the next call, for the device that asked as for every other.

- **What to convert goes by the unit the device's own copy is in.** When that is not the profile's, it brings over what only it has (edits
  not sent, the running workout): converted when `convert` is true, otherwise as they are. When it is the same there is nothing to do,
  also after a switch there and back.
- `seq` is the place of the `unit` record. A device that has read up to there has heard of the switch. It says no more than that: an app that restores a backup, or made the same switch by itself, says the unit again and moves it.
- `unit` and `unitSet` come before every record the switch wrote. They can be on the page before those (`more`).
- `convert` is that of the switch that counts. When another device was first, that may not be what this one asked for: go
  by the answer, and never by the button. When two devices made the same switch, one of them with only the label,
  it is true: the numbers on the server were converted (`sameSwitch`).
- Only the last switch is known. A device that slept through two of them, one with and one without `convert`, goes by the last.
- `putBackTo` not null: nothing was switched. Read the server first, and ask again.

**On the device** (`store/profile/unit.ts`). With an account a switch takes a connection, since only the server can do it for
every device at once. Settings, Units:

1. syncs, so that what waits goes first. When that does not end in step, it says a connection is needed, and nothing changes;
2. asks the server (`askForUnit`), once more after a sync as long as `putBackTo` is not null;
3. syncs again, and takes the switch over from the answer like any other device. Nothing is converted before that.

When no answer came, nothing is noted: if the server did switch, the next sync tells, and asked again the server changes nothing. The
button says what is known (`UnitAnswer`). An app stopped in the middle is the same case. "Keep the numbers, change
the label" goes the same way. A device without a server switches by itself (`switchHere`), and so does the tour.

**Taking a switch over** (`inUnit` in `exchange.ts`). When the answer's `unit` is not that of this copy, the whole copy goes
over at once, the running workout included: converted, or with the new label only, as the answer says. Every time stays as it was, so what
was not sent goes out in the new unit and wins or loses as before. A backup and a reset choose no unit: they are put in the one
that is here.

**An app from before, beside this one**, sees another device's switch, made all at once. When it switches by itself, without a connection
also, it writes `unit`, `unitSet` and then the records. Asked in between, the server says that the numbers were converted; when `unitSet`
turns out to say that only the label was, this app takes its conversion back. Given up: beside a phone with v0.54.0 or
older that switches by itself, an edit not sent yet from before that switch loses, since that version wrote every record as edited then.

**An API token or assistant** reads the profile in one unit (`loadProfile`), also while an old app is halfway through its
switch: a record still in the other one is converted as it is read. It writes over the revision it read, and a switch moves
that, so a write from before it gets a 409. What the revision cannot see is an assistant that read 100 kg, and says 100 after the switch. So in a profile
that may have been switched (it has a `unitSet`, which a restored backup sets too), the MCP tools that take weights refuse them without a `unit`, and convert those
that say one. A call that is tried again after a 409 keeps the unit it was first read in.

### The one call

`sync.exchange { unit, since, limit, edits, start, read }` is the whole sync of a device (`exchange`, #502): its edits go in, and
all that was written since its cursor comes back. All of it is done or nothing. The old calls stay next to it, and a
phone on each can be used side by side. `src/apps/client/store/simulator/newer.js` is a whole device that does it, in
some 120 lines, without storage or screens.

An **edit** is a record as the device has it: `{ kind, id, at, data, deleted?, ord?, movedAt? }`. `at` is when it was last edited or
deleted, and `movedAt` when it was given its place, both on the server's clock. No versions, no ids of changes, no answers kept to be told again.

| The time of an edit is | Then |
|---|---|
| later than the server's | it is written |
| the same | it is the same edit, sent again. Nothing happens |
| earlier | the server's stays, and **is always in the answer**, whatever the cursor says |

The place goes by the same table with `movedAt`. When one of the two wins and the other loses, the record in the answer has the later of each.

The **answer**:

| Field | Says |
|---|---|
| `records` | What was written since `since`, oldest first, and each sent record that is something else here. Whole, with `at`, `movedAt`, `ord` and `deleted`, the weights in the profile's unit. What the device just sent is not said back |
| `cursor`, `more` | Where to ask from next, and whether there is more |
| `written` | How many of the edits were written |
| `refused` | `{ kind, id, error }` for each edit that was not weighed. The others go in without it |
| `unit` | `{ unit, convert, at, seq }`, as `switchUnit` answers it. Null while the server has no profile |
| `start`, `read` | What to send as `start` and `read` the next time |
| `putBackTo` | Not null: the server was put back to a backup since. `records` start from the first one then |
| `now` | The server's clock |

- **A time that is too late.** One more than 10 seconds in the server's future is refused with `AHEAD`, and nothing is made of it. It is not taken as
  now, as the old push does: the device would know the edit by another time than the server. A record that is itself ahead, from
  before the server's clock was put right, can still be edited.
- **The other unit.** While the profile is not in the `unit` the device says, nothing is written and nothing is refused. The records are answered all the same.
  `unit` and `unitSet` are no edits and are refused: the unit is switched with `switchUnit`. The first record written to an empty
  server puts it in the unit of the device it comes from.
- **A server put back.** Edits are written also then: the times alone decide, so there are no versions to be wrong.
- **An app that is too old** gets what every call gives it (docs/API_CONTRACT.md).

#### What the app does

In `src/apps/client`: `store/profile/exchange.ts` asks and takes the answer, `lib/edit-list.ts` keeps the times.

**Before a call:**

- **Keep for each record** `at`, `movedAt` and `ord`, also of a deleted one, and which records wait (are not confirmed). A copy from before has no
  times: it gets them by reading everything once (`since: 0`). What was not sent yet keeps the time it has. Until then the time it last heard of the
  server is the latest that an edit of a record can have (`guess`). That is good for being later than it, and for a server put back, but it never goes out
  with an edit: another device may have edited the record before that, and sent it after. Of an edit of only the place, or only what is in it, the other half goes with 0.
  Once everything was read, a record that is still known by a guess only is not on the server, and goes there if this copy has it.
- **Stamp an edit** with `max(now, at + 1)`, where `now` is on the server's clock and `at` the time the device has for the record. So an edit made on a
  version is always later than that version, also with a slow clock. A deletion is stamped the same way.
- **Another order changes only `ord` and `movedAt`, never `at`.** Every item whose `ord` changes gets a new `movedAt`, `max(now, movedAt + 1)`, also one that
  only made room for another: with its old time the server keeps the old place.
- **Send the whole record** with both times, at most 500 in a call, one call at a time. A body over 5 MB is refused (413): send fewer. One
  that is refused by itself is left out until the next sync, so that it holds up nothing else, and that is said. No answer: send it again, as it is by then.

**With an answer, in this order.** Another order loses data: after a restore the backup's old records would go over the only copy of what was lost, and
numbers already in the new unit would be converted once more. Save all of it together at the end.

1. **Confirm**, only when the answer's `unit` is the one that was sent: what was in the call, was not refused, and was not edited since.
2. **`putBackTo` is not null**: everything the device has waits again, before any record of the answer is taken. Deletions too, each with the times it
   has, but not `unit` and `unitSet`. The server takes what it lost, and `written` in the next answers says how many those were.
3. **`unit.at` is earlier than the last switch the device heard of**: that switch was lost with the backup. Take nothing of this answer, and confirm nothing either
   (step 1): what was sent goes again after it, and one that lost is known as an edit by then. Call `switchUnit` with
   the `unit`, `convert` and `at` of that switch, with the answer's `start` and `read: 0`, and go on from `since: 0`. When it answers with an earlier `at`,
   remember that one. Also when the profile is in that unit already: another device may still know the switch before it.
4. **The unit is another than that of the copy**: convert the copy as it is now, by `unit.convert`, every time staying as it was. Not the records of the
   answer: they are in the new unit already. Go by the answer's `unit`, since the records `unit` and `unitSet` can be pages away. Remember it as the
   last switch (`unit`, `convert`, `at`).
5. **Take each answered record**, unless what waits here is later: what is in it by `at`, its place by `movedAt`, each by itself. It waits no longer when neither
   was later. What was edited here and lost goes under Settings, Data & backup before it is written over.
6. **Refused edits.** `AHEAD`: the device's clock was wrong. Give the edit the answer's `now`, or one more than the time the record had before it, whichever is
   later. Where that is what was refused, or later still, the server does not have that version (it was put back, and its clock was ahead before): then it is `now`. Any other refusal would come again: keep the record aside and say so.
7. **Take `cursor`, `start` and `read`**, and save them with the records, never before them.
8. **Call again** when `more` is true, or something waits that was not in the call or could not be written for the unit.

Two things may look wrong and are not. The running workout and the times earlier versions kept in the profile (`_ts`, `edited`) are no records, and are not sent.
And when two devices log a workout at once, both get the same place in the list: every device then orders the two by their ids, and nothing is
sent for it, nor with the next edit of that list (`placeList`): a device that has read only half of another order can see two on one place as well, and would
move one of them again.

#### What it cannot do

- A device that slept through two switches, one of them with only the label, goes by the last.
- After a restore, with one of the lost switches having changed only the label, a number can be off by the factor between kg and lb: the
  devices make the switches again in the order they come back, around records that were written meanwhile.
- A day of weigh-ins that was edited with v0.71 and had not been sent before the update counts as edited in each of its readings. A
  correction of another one of them, made elsewhere before that, loses.
- An old app sends moved records whole. When it had not heard of an edit or a deletion of one of those, its older copy still
  wins over that, also over one a newer device made. That is so until the old calls go (step 9).

### Put back to an earlier backup

After a restore, a device believes the server still has all it once confirmed, and a sign-out would delete the
only copy of what it has not (#502). So the server says which start of it this is, and the device what it last heard:

- **The server notes each start** (`noteStart`, table `core.server_starts`), after the migrations and before it writes
  anything: an `id` that sorts by time and never comes back, and `cursor`, the highest `seq` its records have. Read
  off the records and not off `core.change_seq`, of which a dump can hold a later place. The profile's lock is held,
  so two processes on one database do not get in each other's way.
- **A device sends** the last `start` it heard of and the highest `seq` it has seen (`read`), of a pull or of the answer to
  its own push. The server was put back when that start is missing, or when a later one began before `read`
  (`serverStart`). An ordinary restart begins at `read` or after it. The answer is `putBackTo`: up to there the
  records are as the device knew them. A device that has heard nothing yet, or an older app, sends neither and
  is told of no restore.
- **A migration that writes records anew**, with a new `seq`, has to insert a start of its own first, with the highest `seq`
  from before it. Otherwise an older backup started under the newer version seems to have everything a device read.
- **The first time a device hears of a start** it reads everything once: a server put back before it could say so may have
  written records below the device's cursor. That is no restore: nothing is sent back or said for it.
- **What a device was told counts as read**, not only the records it was given: `sync.exchange` names the last switch of the unit
  while its record may still be pages away, so `read` is at least the `seq` of that. While `more` is true, `read` is the highest `seq` there is: a
  record that was edited since the page it was on is in a later one, and a backup from before that edit has it on a page the device is past.
- **An older app's push to such a server writes nothing**: the versions its changes were made on are those of what is gone, and an
  assistant's write after the restore may have the same number.

The device's part is in [What the app does](#what-the-app-does). What it does not cover: a database exchanged under a running API, which notes no start (stop the
API first, as in docs/SELF_HOSTING.md), and food, which no device keeps a copy of.

## What the server reads

The reminder tick, the nudge check, the language of a push and the media store's bookkeeping read the
profile from memory (`src/services/api/records.ts` `cachedProfile`): put back together from the records at
start, brought up to date after every write of records, before the write is answered, and read whole
again every ten minutes. Only this server writes the records. An API token reads the profile from the
records too (its `rev` is the cursor), and its write goes in as records: only what differs from the
profile it read (`writeDiff`). The revision is checked inside that write's transaction, under a lock
that keeps every other write of records out, so of two writes over one revision the second gets the 409
(#192). The `rev` of a read, a 409 and a write's answer is read under the same lock: `core.change_seq`
moves before a write commits, and a `rev` that named a change its reader never saw would let the next
write undo that change.

Food reads the body weight, the day note and the training days from these records
(`src/packages/db/body.ts` and `training.ts`), so there is one set of body data.

## The one-time import

`importProfile(db, S)` writes a profile document as records, in one transaction, and only into
an empty profile, so running it twice is harmless. The API runs it on start-up from the
owner's `state-<uid>.json`, without the server's bookkeeping (`_rev`, `_wid`, ...) and document
sync's (`deleted`, `edited`, `undone`, `resetAt`, `resetIds`), and then keeps the file aside as
`state-<uid>.json.imported` (whether or not the profile was empty). A file that cannot be read
stays where it is and is tried again on the next start.

## On the device

The copy of the profile is one document, and beside it are two lists of times by record (`kind:id`), never of data
(`src/apps/client/lib/edit-list.ts`; in the save, `sync`):

- `confirmed`: what the server has, as far as this device knows;
- `pending`: what was edited here and is not confirmed yet.

**An edit is written down when it is made.** `update()` compares the copy from before it with the one after it, only the fields that
changed, and puts what differs in `pending` with the time (`noteEdits`). A whole copy that is put in place on purpose (a backup, a reset)
is compared the same way, then and there. Nothing is worked out later, and **a record that is
missing is never a deletion**: only one that says so is. What waits without being an edit: all that a server put back may have lost (`allAgain`), and what
the server never heard of (`noteUnknown`, and [what a sign-in adds](#signing-in)). Up to v0.69.0 the app compared its copy with hashes of what the server had, each time it synced, and
took what was missing for deleted. A bug, damage or half a save could then delete on the server.

### One save

All that a restart has to know is one save (#502, `store/profile/save.ts`): the copy of the profile, what the sync knows
of it, whose it is, the server, who is signed in, a sign-in's open question, and the copies kept at a sign-out. It is
written whole, so a stop at any moment leaves the save from before or the new one, never half of one, and no start has to
find out which of several parts go together. Up to v0.65 there were a dozen localStorage keys and four files, and most
of what went wrong at a stop or a full disk came from two of them that did not match.

- **Where** (`lib/save-file.ts`): on the phone the file `forklift-save.json`. The app's own plugin (`SaveFile.java`) writes it
  beside the old one, forces it to the disk (`fsync`) and renames it over the old one in one step. In a browser it is one
  localStorage key, `forklift.save`. The token stays in the phone's secure storage.
- **When**: every change, at once. What changes in one go is saved in one go, and while a write is under way the next ones
  wait and go together (`saveNow`). Measured in the Android app on an emulator with 900 workouts (1.7 MB): 17 ms of the
  page's time and about 200 ms until it is on the disk. localStorage took 14 ms, but the WebView writes that to the disk later:
  killed in the middle of a workout, the app lost the last 0.3 to 1 second that way, and at most the write under way with
  the file.
- **Taps from outside the app** (the workout's notification and the widget): the phone keeps each in a queue until it is in a save. The
  save says which are in it (`taken`), so a stop after it, before the queue let go, does not take one in twice, and a stop
  before it loses none. They are taken in on any screen, and before a workout is ended as forgotten (`lib/waiting-taps.ts`). One whose
  workout has ended goes into the saved workout when it is clear which set it was, and is set aside otherwise (`lib/late-taps.ts`).
  The queue keeps that one a minute longer, since what is set aside is in the WebView's storage, which is on disk later.
- **No room**: the last save stays as it is, and the next change tries again, as does going to the background or coming
  back (`unsaved`). What waits for a save to let go of its own copy (the taps of the workout card and the widget) keeps it.
  The phone goes on in memory and says so on every screen (`SyncBanner.tsx`). A browser stops with a screen that says what to do
  (`NoRoom.tsx`), while the sync goes on behind it. Signed out it does not: the sign-in has to stay open.
- **A sign-out** is one write as well (`leaving.ts`): before it the device is signed in with all it had, after it signed out,
  with what had to be kept in the same save. Without room for that nothing changes, and it says so. What is still ticked
  on the notification or the watch while the server is told is kept too, and not called saved until then (`saveNow`).
- **A save that cannot be read**: the phone's app does not start on an empty copy. It says so and tries again (`main.ts`).
  One that is there but is no save is set aside as text.
- **The save of an earlier version** (`move.ts`, with step 9 of #502 it goes): read once, when there is no new one yet. It is in
  localStorage and in the file `opengym-state.json`, which could be the later of the two.
  - The file counts when it is this account's (`opengym-state-owner.json` names the copy in it), later than the one in
    localStorage, and holds something. The emptied copy of a sign-out has a later time than one that was only pulled since,
    and once deleted everything on the server. Of the same time it counts when localStorage has lost what the sync knew, which
    is with the file then: the copy and what is known of it always come from the same place.
  - A later file that nothing names was stopped before it was written whose it is. It is set aside, not taken.
  - A record that cannot be read in the file (#452) stays as localStorage has it, with the edit of it that waits there; one
    that is not there either comes back from the server (`move-mend.ts`).
  - The old save is not touched until the new one has synced completely once (`letGoOfOld`), so a start that does not get
    to its end begins again from it. If it cannot be read the app does not start, and nothing is given up or sent.
  - `store/old-saves.test.jsx` opens saves that v0.61.1 and v0.65.0 wrote, and stops the app at each write on the way.

### What waits, and what is known

- **An edit** gets the server's time, as far as this device knows it, and always one later than that of the version it was made on (`onTop`).
  Edited again, it gets a new time. Put back to how it was, it is an edit too. `pending` and the copy are in the same save, so a stop loses both or none.
- **What is no edit** leaves the lists alone: what an answer brings, a unit switch, check-ins turned round (#487), mending a broken record.
- **Under test, each save is checked** (`save-check.ts`): a record that differs from the last save and neither waits nor came from the
  server is an edit nobody wrote down, and the test fails, whatever it was about.
- **The first sync of a copy** the server never heard of, as one from before the sign-in: all of it goes with `at: 0`, as edited by nobody. That is written where the
  server has nothing, and loses to whatever it has.
- **What lost is kept.** An edit made here that a later one from elsewhere replaces, or that the server refuses, goes under Settings, Data & backup
  before it is written over (`keepLost`), and that is said. It is never sent again. That list is in the WebView's storage, so on a phone the save has it as well for
  a minute (`lately`), for a stop before the storage is on disk.
- **What cannot be read** (#452): a broken record is left out of the copy and its original set aside. That is no edit and no deletion. It comes back from the
  server, which is asked for everything again (`loading.ts`). When an edit of it waited, the edit is with what was set aside.
- **A backup brought in, or a reset**, is an edit too ([below](#backups-and-reset-everything)).
- **A clock that was changed**: each answer says the server's time, and the device keeps how far its own is off (`clockSkew`). A time ahead
  of the server's is refused, and corrected (step 6 above). An edit made between the change and the next answer has a time that is off by as much, and is not
  corrected otherwise: it may lose to one it should have won from, and is kept aside then.
- **Lists**: each item's place is a number (`ord`), so an item can go between two others without moving them (`placeList`). Another order
  is an edit of the places only.

- **One tab of a browser** (#502, `lib/one-tab.ts`). All tabs share the save, so only one runs the
  app: the one that holds the browser's lock `forklift-tab` (Web Locks), which goes by itself when that tab is closed or
  crashes. `main.ts` asks for it before it loads anything of the app; the sync knows nothing of tabs. An installed web
  app counts as a tab, and the Android app does not ask.
  - Another tab says that ForkLift is open in another one, with *Use it here*. That takes the lock over. The tab that had it
    stops there and then: from that moment nothing it does reaches the storage or the server, also when an answer
    comes in late, and it starts over, which ends its timers. What it had not sent is saved, and goes out from the
    new tab.
  - A tab the browser had put to sleep hears that it lost the lock before anything that waited in it runs (measured in
    Chromium, and in `e2e/tests/one-tab.spec.ts`). One that comes back from the cache of pages left behind has no
    lock any more, and starts over.
  - What was only in memory for want of room (below) is lost with the tab, as at a restart.
  - Plain http has no such lock (localhost has). The app then opens in every tab, and nothing keeps two of them apart:
    the last one to save wins, with its copy and what it knows of that, so nothing is taken for deleted
    (`useStore.other-copy.test.jsx`).
- **When**: a second and a half after an edit, every half minute, on focus and when the connection comes back. One call at a time. What is edited while one is
  on its way goes with the next.
- **A server put back to an earlier backup** (#502): with `putBackTo` everything this device has waits again, each record and deletion with the time it
  had. So the server takes what it lost, and what was written after the restore stays, whichever device comes first.
  - `back` counts what the server took, until it is all there and said: "Your server was put back to an earlier copy. This
    phone sent back 12 changes." Closed in between, the app goes on at the next start and says it then.
  - A sign-out with nothing to send asks the server once more first. When it does not answer, or refuses the phone (it
    was put back to before the phone was paired), a phone keeps the whole copy aside, as for unsent changes. A browser, which
    may be shared, does not.

### Signing in

The account's profile takes the place of the copy that is here, and what only this device has is added to it, or not (`store/profile/adopting.ts`). No two
profiles are merged: what goes in is an edit like any other, by the rule of every edit (`adding.ts`).

- **"Add them"**: what only this device has is an edit of now: the account's profile was just read, and a reset made elsewhere before it must not take it along. What both have stays as the account has it. A record that was deleted in the
  account comes back, as an edit of now, since that is what was asked for. Two weigh-ins of one day are two, a day of
  the plan with nothing in it takes this device's, and favourites are of both.
- **The other version** of what both have is set aside (Settings, Data & backup), and that is said. Settings and what the app works out from the workouts are not.
- **Numbers are converted** into the account's unit, never relabelled, also where the account once switched only its label (#470).
- **"Keep profile as is"** keeps the whole copy on the device, also when it holds only notes or a plan. It can be saved as a backup file. So does
  a sign-in that has nothing to ask, where this device has another version of something, or favourites.
- What was edited after the sign-in began, while the server could not be reached, is the account's own edit of now, whatever the answer. The
  open question knows what each record was when it began (`had`, `store/profile/since.ts`).
- **The same account back** on a copy that has its lists: there is nothing to ask, and it syncs as after any time offline. A copy of the
  account's without lists (from an old version) is added record by record: the later by its own time stands. Where neither says when it was
  edited, the time of the whole copy decides, and the account's version is set aside if it goes.
- **At another address** the same account is the same server moved, since an account's id is random. The copy keeps its lists, reads all of the
  server again, and offers all it has with the times it has (`atAddress`), as after a server was put back: it may be an older copy of it.
- A profile with nothing in it takes all of this device's, with its unit, and nobody is asked.
- **The answer and what follows from it are one save.** Stopped before it, the app asks again. Stopped after it, there is only something left to send.
  `useStore.sign-in.test.jsx` stops the app at every save of every one of these.

**A token that cannot be read is no refusal.** The phone's secure storage can be slow or locked for a while. Nothing is sent without the token
meanwhile, since the server would answer that it does not know this phone. It counts as having no connection, and every request tries to read it
again (`lib/api.ts` `onceRead`). Only a server that refused a token that was sent, or a phone that has none, asks for the password.

### Backups and "Reset everything"

Both change the copy that is here, by an edit of now of each record they change (`store/profile/backups.ts`). It waits in the lists, in the same save, so it
does not matter whether there is a connection, or whether the app is closed before one comes. The server's profile is not needed for it.

- **"Merge them in"** adds what the backup has and the profile has not (`adding.ts`, as at a sign-in). What both have stays as it is here, and the version of
  the backup is set aside where a person made it, unless the two differ only by what rounding makes of a weight in the other unit. What the backup does not
  have is left alone, and so is how the app is set; its schedule comes along only where nothing is planned here. When the server could not be asked first, what is
  added waits as edited by nobody (`at: 0`), so a version or a deletion that only the server has stands, and the one of the backup is set aside then. The lists keep the time of the
  import with it for that (`brought`), also once it was sent: the other device may have been without a connection too, and what it did before the import get there later.
  An exercise that was merged into another one in the backup is that one here as well.
- **"Replace"** deletes what is here and not in the backup, and puts the rest as it is there. The app first gets in step with the server, for ten seconds at most,
  so that the question can say how many workouts that is. It deletes only what was here as the question came: `known` holds those, and what came in from elsewhere while the
  question was open stays. Without an answer from the server it says so, and what only the server has stays.
- **A weigh-in** is a record like any other: merged in, one that is here stays, and the others of that day come with it. A
  measurement of a backup from before it had an id of its own is another version of the one that day has here (`onItsDay`).
- **"Reset everything"** means all there is, also what this device has not heard of. So the save remembers when it was (`reset` in `sync`): what comes in with an earlier time
  is reset as well, with the time of the reset (`wipeOlder`), until the server was read to its end once. A later edit stands, wherever it was made.
  A reset later than the answer to a call that was sent after it was made by a clock that runs ahead, and is moved back. One made while the
  answer was on its way is rightly later than that, by as long as the answer took.
- **The unit** stays the one that is here. A backup in the other one is converted.
- **The running workout** goes on. The one in a backup comes back only where none runs and it is not in the history yet.
- **What an earlier version kept in the backup** for its merges (`deleted`, `edited`, `undone`, `resetAt`, `resetIds`, `unitSet`) is left out. Backups of every version can be opened.
- **Food** is in the file and is not brought back. The question says so.

### Signing out

A sign-out sends first what waits. With nothing left, the copy goes, but for a workout that runs. Otherwise **the whole save is kept as it is** (#451,
`store/profile/kept.ts`), under its server and account, with its two lists. An account can have more than one of those. The next sign-in as that account
on that server goes on from it, as if the device had only been offline (`goOn`): what waits goes out with its own time. What the copy in its place
holds unsent goes along: of each record the later edit (`joinCopies`). A kept copy without its lists (from an older version, or a guest's under an open
sign-in question) cannot say what was not sent, and is added as at a sign-in. A workout that was kept alone comes back alone.

What is kept waits for the address it was made at. Signed in to the same account at another one, the app says so, and Settings asks whether the server has
moved (`takeKept`). It does not decide that itself: with a second copy of the server running, the changes would go to the wrong one, and be gone from here.

### Food that waits

The diary, the pantry, and notes and pictures each have a list of what did not reach the server yet (`lib/food-outbox.ts`, `food-pantry.ts`,
`food-details.ts`). They are in localStorage, beside the save. **Each account has lists of its own**, by server and account (`lib/food-waiting.ts`), so food of
one account is never sent as another's:

- The profile's store says whose lists count (`tellFood`), and the food is sent only while that one is signed in. As that ends, what is on its way is let go
  of (`Turn.signal`), and an answer that still comes settles the list it was sent from. On the phone nothing is sent from the moment a new
  token is in place until the account has been switched over (`pauseFood`).
- What waits counts: Settings does not say "All synced", and a sign-out sends it first, or says that it did not go. Signed out anyway, it stays
  for that account and goes at its next sign-in. "Changes kept for ..." names it, and removing those removes it too.
- An account whose server has moved to another address takes its lists along, as it does the copy; what is kept from before a sign-out goes
  with the kept copy. An app killed just after the change finds them at the next start, by the account (`claimFood`).
- An item that can never be sent is set aside, and the others go. It does not count.
- What a guest logged goes with the answer at the sign-in: sent with "Add them", set aside with "Keep profile as is".
- Up to v0.71 the lists did not say whose they are. At the first start they go to the account that the device is of. With nobody signed in
  that is not known: at the next sign-in they are set aside, and not sent.

### From the version before

Up to v0.69.0 the save had no list of edits (`store/profile/old-recs.ts`, with step 9 of #502 it goes). The first start works it out once more, as that version
did, from the hashes, the times of the edits and the batch without an answer, and writes the two lists. What is missing in the copy counts as deleted only where that
version had noted the deletion (or, in a save so old that it has no times, where no row is damaged). The versions kept no time of what was confirmed, so everything is read once (`since: 0`). The old notes stay in the save (`before`) until
that is done. The save says which form it has (`v`: 1, now 2), also for the copies kept at a sign-out.

`store/old-saves.test.jsx` opens saves that v0.65.1 and v0.69.0 wrote, with edits waiting, a batch without an answer and a running workout, and stops the app at
every write until all is on the server.

### Where the code is

`store/useStore.ts` is the store the app imports. What its actions do is in `store/profile/`, one file per
job, as plain functions that take the store's context (`context.ts`: `get`, `set`, and what the store
remembers between calls, such as the timers and the request in flight).

| Job | File |
|---|---|
| The empty profile and its defaults | `defaults.ts` |
| A change: an edit, an edited past workout | `edits.ts` (its draft in `draft.ts`) |
| Switching kg and lb | `unit.ts` (asking), `exchange.ts` (taking it over) |
| The one save | `save.ts` (its parts in `types.ts` and `shapes.ts`) |
| Changing the copy, and when that is sent | `saving.ts` |
| Reading the save at the start, and data that cannot be read | `loading.ts`, `set-aside.ts` |
| The save of an earlier version | `move.ts`, `move-mend.ts` |
| The sync: the call, and taking its answer | `exchange.ts` |
| Where this copy stands with the server | `records.ts` (its lists in `lib/edit-list.ts`), `old-recs.ts` |
| The check of each save, in tests | `save-check.ts` |
| When to ask the server again | `checks.ts` |
| What this device still owes the server | `owed.ts` |
| Adding what another copy has | `adding.ts` |
| What was edited after a sign-in began | `since.ts` |
| Another copy in this one's unit | `in-unit.ts` |
| Whose the food is that waits | `lib/food-waiting.ts` |
| What the screens say about the connection | `connection.ts` |
| The start: a paired phone, an unpaired one, a browser, the demo | `boot.ts`, `start.ts` |
| Signing in, and what becomes of the data already here | `signing-in.ts`, `adoption.ts`, `adopting.ts` |
| Signing out, and changes kept for an account that left | `leaving.ts`, `kept.ts` |
| Backups, importing one, resetting everything | `backups.ts` |
| Weigh-ins of v0.71 and before by today's ids | `fixed-ids.ts` |
| The tour's sandbox | `tour.ts` |

Who is signed in on which server is the session (`session.ts`): an answer that arrives for one this device
has left is dropped. In these files the order of the steps is often the point (what changes together is changed before
the next `await`, so that it is saved in one go), and the comments say why.
