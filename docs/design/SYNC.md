# How the profile is synced

The app keeps the profile as one document on the device and works without a connection. The server keeps
the same profile as records in Postgres, and devices exchange only the records that changed, with the
tRPC procedures `sync.push` and `sync.pull`. One owner per server, so no table has a user column.
[One call](#the-one-call), `sync.exchange`, is there to take the place of both (#502); no app makes it yet.

The tables are Drizzle's (`src/packages/db/schema.ts`): `gym` holds the training profile, `core` what
belongs to no single domain (the day note, the owner, the sessions, the sequence every synced write takes
its place from). Food has its own schema, `nutrition`, and is not synced this way: the app asks for it
and keeps only the diary writes that wait for a connection (`src/apps/client/lib/food-outbox.ts`). A
write leaves that list only when the server took it or refused it for good (400, 404, 422). A change that
waited is sent with its age (`agoMs`), and the server keeps the entry's last change made, by its own clock.

Random orders of edits check all of this from the outside: [SYNC_SIMULATOR.md](SYNC_SIMULATOR.md).

## The records

What the document becomes (`src/packages/db/records.ts`, without dependencies, so the app uses the
same file):

| Kind | From the document | Id | Table |
|---|---|---|---|
| workout | `workouts[]` | its `id` | `gym.workouts` (+ `date`, `exercise_ids`) |
| routine | `routines[]` | its `id` | `gym.routines` |
| exercise | `customEx[]` | its `id` | `gym.exercises` |
| weigh_in | `bodyweight[]` | `<day>` or `<day>\|<t>` | `gym.weigh_ins` (+ `date`, `weight`) |
| measurement | `measurements[]` | `<day>` or `<day>\|<t>` | `gym.measurements` (+ `date`) |
| gym_card | `gymCards[]` | its `id` | `gym.gym_cards` |
| equipment_profile | `equipProfiles[]` | its `id` | `gym.equipment_profiles` |
| programme | `programmes{}` | the key | `gym.programmes` |
| day_form | `dayForm{}` | the date | `gym.day_forms` (+ `date`) |
| day_note | `dayNotes{}` | the date | `core.day_notes` (+ `date`, `tag`) |
| map_entry | each key of `exWeights`, `plates`, `loadKind` and the other keyed maps | `<map>:<key>` | `gym.map_entries` (+ `map`, `key`) |
| setting | every other top-level key | the key | `gym.settings` |

The running workout (`active`) stays on the device until it is finished. Sets stay inside the
workout's `data`. Every table has the same bookkeeping: `version` (the record's own write
count, which a device sends back as the version it last saw), `seq` (from `core.change_seq`, so a
device asks for everything past the `seq` it has), `ord` (the item's place in its list),
`updated_at`, `deleted_at` (a tombstone, kept so the deletion reaches every device) and `data`
(the record as the app knows it), `unit` (kg or lb: what the weights in `data` are in), and `edited_at`
(when the device made the last edit, ms; empty for a record from the import) and `moved_at` (when it was last given another
place, ms; empty for a record not moved since that is kept). The lifted columns are rewritten from `data` on every write.

## On the server (`src/packages/db/sync.ts`)

**Who wins is one rule, in one function (`weigh`): the later edit.** What is in a record and its place are weighed apart, by
`edited_at` and `moved_at`: a list put in another order never wins over an edit of what is in it, or the other way
round. The same time is the same edit, sent twice. An edit made on the version that is there gets a time later
than that one's (`onTop`). A conversion between kg and lb is no edit: both times stay. Every
way in goes by it: the one call, the changes below, and an assistant's write (`writeDiff`), which gives a new place, and its time,
only to what the assistant moved and to what has to make room for that.

A device sends **changes**: `{ opId, kind, id, baseVersion, at, ord?, data?, deleted?, unit? }`, each made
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
  device keeps the offset to its own clock (`lib/record-sync.ts` `clockOffset`, kept across restarts)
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
  in lb. Each record keeps the unit it was written in (`unit`), and a pull says it. Only a backup in the other unit still
  leaves some in the old one for a while (it sends its unit first), and an app from before #502 that switches by itself:
  whoever pulls such a record converts it, and sends it back. "Keep the numbers, change the label" (`unitSet.convert` false)
  puts every record in the new unit as it stands. A change without `unit`, from an older app, is taken to be in
  the profile's.
- **A default is not a choice**: a setting an update added starts at its default on each device
  (the store's `DEF`). Until the server has answered about it, the device sends it with `at` 0, so it
  fills the record in when there is none and loses to whatever another device chose; a pulled value is
  taken over it. Before this, updating a phone switched back on what had been switched off elsewhere.
- **A deletion** leaves a tombstone, also of a record that was never there. Deleting what is already deleted only makes the time of the
  deletion later, with a new `seq`, so that every device knows the time to be later than.
- **A retry** (the same `opId`, kept in `core.sync_ops`) gets its first answer and writes nothing,
  so a device that lost the response can send its outbox again. Sent twice at once, the second
  waits for the first and gets its answer (#192).
- **Two devices at once** take turns, one change at a time: each transaction holds the profile's lock
  (an advisory lock) until it is committed. So a record made on two devices at the same moment is a
  conflict like any other, and the later edit wins (#426).
- **Not a change** (unknown kind, no id, a `map_entry` id without `<map>:`) comes back `invalid`,
  and the rest of the batch goes ahead.

A device **pulls** with `changesSince(since)`: every record with `seq > since`, tombstones
included, oldest first, in pages (`more`), and the `cursor` to ask from next time. A pull takes no
lock, so it never waits for a write: a write takes its `seq` and is committed under the profile's lock, so
records are committed in the order of their `seq`, and a pull that saw one has seen every one before it.
Two writes that overlapped could be committed the other way round, and a pull in between then asked
from past the one it had not got (#426). So anything that writes a record must take that lock first. A
transaction left idle for 30 seconds is ended by Postgres (`openDb`), so a frozen process cannot keep it.

### Switching kg and lb

`sync.switchUnit { unit, convert }` puts the whole profile in `unit` (`switchUnit`, #502), for a device that asks. A backup put in place, a
reset and an app from before this choose a unit by pushing `unit` and `unitSet`, which stays allowed. One transaction, under the profile's lock:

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

`at` is for a switch the server lost when it was put back to a backup ([below](#the-one-call)): made again with its own time, unless a later one is there.

**What a device is told.** The answer has `unit`, `convert`, `seq` and `at` (when it was switched), and `start`, `putBackTo` and `now` as a push has. The
numbers come with the next pull, for the device that asked as for every other.

- **What to convert goes by the unit the device's own copy is in.** When that is not the profile's, it brings over what only it has (edits
  not sent, the running workout): converted when `convert` is true, otherwise as they are. When it is the same there is nothing to do,
  also after a switch there and back.
- `seq` is **the point since when**: the place of the `unit` record. A device that has pulled up to there has heard of the
  switch. It says no more than that: an app that restores a backup, or made the same switch by itself, says the unit again and moves it.
- `unit` and `unitSet` come before every record the switch wrote. They can be on the page before those (`more`).
- `convert` is that of the switch that counts. When another device was first, that may not be what this one asked for: go
  by the answer, or the pulled `unitSet`, and never by the button. When two devices made the same switch, one of them with only the label,
  it is true: the numbers on the server were converted (`sameSwitch`).
- Only the last switch is known. A device that slept through two of them, one with and one without `convert`, goes by the last.
- `putBackTo` not null: nothing was switched. Read the server first, and ask again.

**On the device** (`store/profile/unit.ts`). With an account a switch takes a connection, since only the server can do it for
every device at once. Settings, Units:

1. syncs, so that what waits goes first. When that does not end in step, it says a connection is needed, and nothing changes;
2. asks the server (`askForUnit`), once more after a pull as long as `putBackTo` is not null;
3. syncs again, and takes the switch over from the pull like any other device. Nothing is converted before that.

When no answer came, nothing is noted: if the server did switch, the next pull tells, and asked again the server changes nothing. The
button says what is known (`UnitAnswer`). An app stopped in the middle is the same case. "Keep the numbers, change
the label" goes the same way. A device without a server switches by itself (`switchHere`), and so does the tour.

**Taking a switch over** (`followSwitch` and `switchToFollow` in `records.ts`). When the pulled `unit` is not that of this copy, the whole copy goes
over at once, the running workout included: converted, or with the new label only, as the pulled `unitSet` says. What was not sent keeps its
edit time and goes out in the new unit (`afterSwitch` in `lib/edit-times.ts`), and what the server confirmed counts as confirmed with its
converted numbers, which are the server's own, so nothing goes back. A backup put in place here that is not sent yet has chosen a
unit too: of the two, the later one counts. When this device takes its own for the later one and the server does not, the answer to the push says so,
and the copy goes over then (`sendBatch`). A `unit` that comes without its `unitSet` was read between those two writes, so
the server is asked once more before anything is converted.

**An app from before, beside this one**, sees another device's switch, made all at once. When it switches by itself, without a connection
also, this app sees `unit` and `unitSet` come in, and the records after them. Given up: beside a phone with v0.54.0 or
older that switches by itself, an edit not sent yet from before that switch loses, since that version wrote every record as edited then.

**An API token or assistant** reads the profile in one unit (`loadProfile`), also while an old app is halfway through its
switch: a record still in the other one is converted as it is read. It writes over the revision it read, and a switch moves
that, so a write from before it gets a 409. What the revision cannot see is an assistant that read 100 kg, and says 100 after the switch. So in a profile
that may have been switched (it has a `unitSet`, which a restored backup sets too), the MCP tools that take weights refuse them without a `unit`, and convert those
that say one. A call that is tried again after a 409 keeps the unit it was first read in.

### The one call

`sync.exchange { unit, since, limit, edits, start, read }` is the whole sync of a device (`exchange`, #502): its edits go in, and
all that was written since its cursor comes back. All of it is done or nothing. **No app makes it yet.** The old calls stay next to it, and a
phone on each can be used side by side. `src/apps/client/store/simulator/newer.js` is a whole device that does it, in
some 120 lines.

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

#### What the app has to do (step 6b)

**Before a call:**

- **Keep for each record** `at`, `movedAt` and `ord`, also of a deleted one, and which records wait (are not confirmed). A copy from before has no
  times: it gets them by reading everything once (`since: 0`). What was not sent yet keeps the time it has (`edits`).
- **Stamp an edit** with `max(now, at + 1)`, where `now` is on the server's clock and `at` the time the device has for the record. So an edit made on a
  version is always later than that version, also with a slow clock. A deletion is stamped the same way.
- **Another order changes only `ord` and `movedAt`, never `at`.** Every item whose `ord` changes gets a new `movedAt`, `max(now, movedAt + 1)`, also one that
  only made room for another: with its old time the server keeps the old place.
- **Send the whole record** with both times, at most 500 in a call, one call at a time. A body over 5 MB is refused (413): send fewer. No
  answer: send it again, as it is by then.

**With an answer, in this order.** Another order loses data: after a restore the backup's old records would go over the only copy of what was lost, and
numbers already in the new unit would be converted once more. Save all of it together at the end.

1. **Confirm**, only when the answer's `unit` is the one that was sent: what was in the call, was not refused, and was not edited since.
2. **`putBackTo` is not null**: everything the device has waits again, before any record of the answer is taken. Deletions too, each with the times it
   has, but not `unit` and `unitSet`. The server takes what it lost, and `written` in the next answers says how many those were.
3. **`unit.at` is earlier than the last switch the device heard of**: that switch was lost with the backup. Take nothing of this answer. Call `switchUnit` with
   the `unit`, `convert` and `at` of that switch, with the answer's `start` and `read: 0`, and go on from `since: 0`. When it answers with an earlier `at`,
   remember that one. Also when the profile is in that unit already: another device may still know the switch before it.
4. **The unit is another than that of the copy**: convert the copy as it is now, by `unit.convert`, every time staying as it was. Not the records of the
   answer: they are in the new unit already. Go by the answer's `unit`, since the records `unit` and `unitSet` can be pages away. Remember it as the
   last switch (`unit`, `convert`, `at`).
5. **Take each answered record**, unless what waits here is later: what is in it by `at`, its place by `movedAt`, each by itself. It waits no longer when neither
   was later. What was edited here and lost goes under Settings, Data & backup before it is written over.
6. **Refused edits.** `AHEAD`: the device's clock was wrong. Give the edit the answer's `now`, or one more than the time the record had before it, whichever is
   later. Any other refusal would come again: keep the record aside and say so.
7. **Take `cursor`, `start` and `read`**, and save them with the records, never before them.
8. **Call again** when `more` is true, or something waits that was not in the call or could not be written for the unit.

#### What it cannot do

- A device that slept through two switches, one of them with only the label, goes by the last.
- After a restore, with one of the lost switches having changed only the label, a number can be off by the factor between kg and lb: the
  devices make the switches again in the order they come back, around records that were written meanwhile.
- Changing a weigh-in deletes one record and writes another. A device that had only heard of the first when the server was put back
  (they were on two pages) deletes it there again, and the other is gone with the backup.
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
  while its record may still be pages away, so `read` is at least the `seq` of that.
- **A push to such a server writes nothing**: the versions its changes were made on are those of what is gone, and an
  assistant's write after the restore may have the same number.

The device's part is below. What it does not cover: a database exchanged under a running API, which notes no start (stop the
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

## On the device (`src/apps/client/lib/record-sync.ts`)

The store (`store/profile/records.ts`, `push-pull.ts`) keeps, per account and server (`sync` in the save, below), what it last agreed with the server
about each record (version, a hash of its data, its place), the cursor of the last pull, and a
batch sent without an answer yet, which goes again as it is so the server answers it once.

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

### What it knows of each record

- **Push**: the records this copy holds differently from what the server confirmed, as changes
  on the versions last seen, each with the time of its own edit; 500 at a time. A change that lost comes back
  with the server's record, which the copy takes, unless the record was edited here since.
- **When each record was edited** (#440, #443, `lib/edit-times.ts`): the save keeps, for every record the
  server has not settled, when it was last edited here and a hash of what that edit left (`edits`). With one time for all
  changes, an old edit won over a newer one from another device whenever something else was edited later.
  - An edit made while a batch with that record is on its way or waiting is marked (`again`): the batch's
    answer does not settle it. If the batch lost, the record stays as it is here and goes out next, still on
    the version it was made on, so the server weighs the two edits by their times. That holds for an edit
    that puts back what was there before, too. Put back before anything was sent, it is no edit.
  - What changes the copy without being an edit leaves the times alone: a pull, a unit switch (above), mending a broken
    record. What only this device converted goes out with time 0, so it loses to any edit it meets, and the server keeps the time of
    the record's last edit. When the hash no longer matches, the time is not used, and the
    change goes out as made when the copy last changed (`_ts`).
  - Check-ins in the old form (#487) are turned round when a copy is taken: at the start, a kept
    copy or a backup (`lib/new-days.ts`). The hashes of what the server had are
    turned with them, so a day the server had is not sent, and one it had not goes out with the time it was given.
  - An item that is only placed anew, because another device gave one of its own the same place, is not
    edited: it goes out with time 0, so it loses any conflict.
  - A copy from a version that kept no times gets them once, from when the copy last changed. What differs from
    the batch on its way counts as edited since.
  - A record that cannot be read in the saved copy is no edit and no deletion (`recsAfterMending`, `loading.ts`):
    it comes back from the server. A row that lost its id (#489) may be any record the copy has no more, so all of
    those in its list come back, but the ones noted as deleted here (`withNameless`). The same for a row that still goes
    by a name, where the sync knows nothing of that and the row is broken, or a workout without an id (`strays`): it
    stays, beside the record it was. What is left of a broken record the sync does not know yet goes up with time 0: written where the server has
    none, and never over another.
  - A backup put in place, or a reset, is an edit of everything the server has not settled, at that time.
    It also chooses the unit then, whichever switch the backup remembers.
  - **A clock that was changed**: a time before the server's last answer or before an edit made earlier, or one
    in the server's future, cannot be right. It is moved by as much as the clock turns out to be off, once the server has answered again; for a
    clock that was put back, a push asks for that first. A smaller change made without a connection, which
    leaves a time that could be right and is later than the edit before it, is not noticed.
- **One tab of a browser** (#502, `lib/one-tab.ts`). All tabs share the save, so only one runs the
  app: the one that holds the browser's lock `forklift-tab` (Web Locks), which goes by itself when that tab is closed or
  crashes. `main.ts` asks for it before it loads anything of the app; the sync knows nothing of tabs. An installed web
  app counts as a tab, and the Android app does not ask.
  - Another tab says that ForkLift is open in another one, with *Use it here*. That takes the lock over. The tab that had it
    stops there and then: from that moment nothing it does reaches the storage or the server, also when an answer
    comes in late, and it starts over, which ends its timers. What it had not sent is saved, and goes out from the
    new tab, a batch without an answer as it was.
  - A tab the browser had put to sleep hears that it lost the lock before anything that waited in it runs (measured in
    Chromium, and in `e2e/tests/one-tab.spec.ts`). One that comes back from the cache of pages left behind has no
    lock any more, and starts over.
  - What was only in memory for want of room (below) is lost with the tab, as at a restart.
  - Plain http has no such lock (localhost has). The app then opens in every tab, and nothing keeps two of them apart:
    the last one to save wins, with its copy and what it knows of that, so nothing is taken for deleted
    (`useStore.other-copy.test.jsx`).
- **Pull**: on every check (the half-minute poll, focus, coming back online) the records written
  since the cursor. A record changed here and not yet sent stays as it is here; its change goes
  out and the server decides. The cursor then stays before that record, so the next pull brings it
  again: a push sent twice is answered as the first time, which says nothing of what was written on
  top of it. This device's own change, taken back here before its answer came, waits the same way. When the
  server has just what this copy does, there is nothing left to send, unless the edit was made after the
  pull was asked for: something else may have been written in between.
- **An answer that comes late** (#435): a push does not wait for a pull under way. When a pull lands,
  what another pull has read meanwhile (up to the cursor) and what a push has settled at a later version,
  a deletion included, is left out of it. The cursor never moves back.
- **Signed out with something unsent** (#451, `store/profile/kept.ts`): the copy is kept on the device, with where it
  stood with the server beside it (`sync`: the cursor, `known`, `edits` and the batch without an answer). The next
  sign-in puts both back and pulls, as if the device had only been offline (`goOn`): only what was not sent goes
  out, each change with its own time and on its own version. What the copy in its place holds unsent goes along
  (`withOwnEdits`). A kept copy without `sync` (from an older version of the app, or a guest's
  under an open sign-in question), or one without `heard` whose server was made anew or put back from a backup (`sameServer`:
  a record known then is there no more, nor as deleted), cannot say what was not sent: it is merged in whole, and what then differs goes out as edited at the sign-in.
- **A server put back to an earlier backup** (#502, `lib/put-back.ts`; `sendBack` in `records.ts`). The save keeps what was
  heard of the server (`heard`): its start, `read`, up to where everything was pulled (`pulled`) and when (`at`). Told
  `putBackTo`, a pull reads everything from the start, and what is known of the versions is forgotten:
  - What the server has at the version this device knew, or a later one, from before `putBackTo` was not lost, and is as in
    any pull.
  - A record has no edit time on the device, so the rest of this copy counts as edited at `at`, a record pushed since then
    when that was answered (`sent`), and an edit not sent yet when it was made. All that differs goes out on
    version 0, which no record has, so the server weighs it by its times: what it lost is written, and what an
    assistant wrote after the restore stays.
  - What the server has and this copy does not was deleted here only if its `seq` is no later than `putBackTo` and
    `pulled`. A later one may be a workout another device logged offline before the restore, so it is taken.
  - The price of having no edit times, with two devices: a deletion is undone when the other device had sent the record
    back first. And an edit made offline on one device before the other last pulled, and sent after the restore, loses
    to that other one's older copy.
  - `back` names what is going back, until it is there and said: "Your server was put back to an earlier copy. This
    phone sent back 12 changes." Closed in between, the app goes on at the next start and says it then.
  - A sign-out with nothing to send asks the server once more first. When it does not answer, or refuses the phone (it
    was put back to before the phone was paired), a phone keeps the whole copy aside, as for unsent changes. A browser, which
    may be shared, does not. A kept copy has its `heard` along and does all this at the next sign-in.
- **The first pull** for an account on a device takes the server's records over this copy's, and
  what only this device has goes up after.

List order travels as each item's place (a number, `ord`), so an item can go between two others
without moving them (`placeList`).

### Where the code is

`store/useStore.ts` is the store the app imports. What its actions do is in `store/profile/`, one file per
job, as plain functions that take the store's context (`context.ts`: `get`, `set`, and what the store
remembers between calls, such as the timers and the request in flight).

| Job | File |
|---|---|
| The empty profile and its defaults | `defaults.ts` |
| A change: an edit, an edited past workout | `edits.ts` (its draft in `draft.ts`) |
| Switching kg and lb | `unit.ts` (asking), `records.ts` (taking it over) |
| The one save | `save.ts` (its parts in `types.ts` and `shapes.ts`) |
| Changing the copy, and when that is sent | `saving.ts` |
| Reading the save at the start, and data that cannot be read | `loading.ts`, `set-aside.ts` |
| The save of an earlier version | `move.ts`, `move-mend.ts` |
| Sending and fetching records | `push-pull.ts`, `records.ts` |
| When to ask the server again | `checks.ts` |
| What this device still owes the server | `owed.ts` |
| A merge with another copy | `merging.ts` |
| What the screens say about the connection | `connection.ts` |
| The start: a paired phone, an unpaired one, a browser, the demo | `boot.ts`, `start.ts` |
| Signing in, and what becomes of the data already here | `signing-in.ts`, `adoption.ts`, `adopting.ts` |
| Signing out, and changes kept for an account that left | `leaving.ts`, `kept.ts` |
| Backups, importing one, resetting everything | `backups.ts` |
| The tour's sandbox | `tour.ts` |

Who is signed in on which server is the session (`session.ts`): an answer that arrives for one this device
has left is dropped. In these files the order of the steps is often the point (what changes together is changed before
the next `await`, so that it is saved in one go), and the comments say why.
