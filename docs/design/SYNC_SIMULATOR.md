# The sync simulator

A net under the sync ([SYNC.md](SYNC.md), #502). It plays random orders of what people and phones do, and looks at how
it ends. It says nothing about how the sync works inside, so it stays valid when that is replaced.

Two devices and an assistant add, edit, delete, reorder, weigh in (also twice a day, and moved to another), run a workout and switch the unit, both ways.
Meanwhile connections drop, answers come late or never, apps are stopped at any write (on the phone each of a save's
three steps counts as one: write, `fsync`, rename), storage is full, clocks are
wrong, devices sign out and in, and the server is put back to an older backup. Then everything gets a connection,
room and time, and three things must hold, also after both apps are started once more:

1. the two devices and the server have the same;
2. every record is as its last edit left it;
3. nothing is gone that nobody deleted.

"Last edit" comes from what the simulator itself did, by its own clock, never from the app's bookkeeping. What a
button should do is worked out on a copy beside the app, and has to be what its screen shows right after.

An app that says it cannot save is taken at its word: what is edited on it then may be lost when it is stopped, and
nothing else. In a browser nobody edits then, since the app has stopped there.

## Running it

From `src/apps/client`:

| Command | Does |
|---|---|
| `pnpm exec vitest run store/sync-simulator.test.jsx` | The quick size, part of `pnpm test`: 40 runs, the faults, the known failures, and the runs that went wrong once |
| `pnpm sim:sync` | The runs 1 to 3000, in a few minutes |
| `pnpm sim:sync --runs 500 --from 3001` | Others: a number of runs and the first seed. `--jobs 2` on a busy machine |
| `pnpm sim:sync --known` | Also tells the shortest run it met of each known failure |
| `pnpm sim:sync --beside` | The same runs beside a third device (below) |
| `pnpm sim:sync --backups` | The same runs with backups, resets and sign-ins in them (below) |
| `VITE_SIM_RUNS=6000 pnpm exec vitest run store/sync-exchange.test.js` | Only devices written from the rules, in about 20 seconds. `VITE_SIM_FROM` for other seeds |
| `pnpm sim:sync --run '{…}'` | One run again, with every call |

**Run the long one before and after a change of the sync**, and `--backups` as well when it is about imports, resets or signing in. The quick size only catches what is plainly broken. The
long one ends with an error when there is a failure it does not know, or clearly more of a known one. It also says
how much could be judged at all: for how many records more than one end was right (3.7% at first), and in how many runs
the order of a list was sure (48%). It counts the unit switches too: those without a connection do not happen. A change that makes the first grow or the second shrink has put holes in the net.

A unit switch is done by the server, so what it has to leave is worked out from the server's profile at that moment, and is an edit
like any other in what has to hold at the end. In two of five the connection goes, or the app is stopped, right after the server
did it and before it could say so. The step looks at the screen as well: without a connection nothing may change, with a
good one all has to be switched, and what the app says of it has to be true.

**A device written from the rules**, `simulator/newer.js`, is all that a device has to do to sync ([SYNC.md](SYNC.md#the-one-call)), in some 120
lines, without storage or screens. It was there before the app synced that way, and shares none of its code, so where the two disagree one of them has the
rules wrong.

- `--beside` has one as a third device next to the two apps: it edits 6 to 17 times, and the unit is switched one to
  three times. Its runs are apart from the others, which stay the same, and have counts of their own (`beside` in
  `known-failures.js`), with more edits and switches in each. The quick size plays 15 of them.
- `store/sync-exchange.test.js` has two of them and an assistant, and no app. **No failure is known there and none is
  allowed.** What it leaves out is said in [SYNC.md](SYNC.md#the-one-call): a run has either a server put back or one switch that changes only the label.

**Backups, resets and sign-ins**, `--backups`, happen in runs of their own as well, at any moment of what else goes on there:

- A backup is exported, and imported later: that one, or one of two that are there from the start, in kg and in lb. The answer is "Merge them in" or "Replace anyway", at once or only after other things have happened.
- Everything is reset. A sign-in ends, somebody signs in again, or as another account in between.
- In three of ten the phone starts with the save of v0.65.1, v0.69.0 or v0.71.4 (`store/old-saves`), in one of the states it was left in. Up to v0.71 a day of weigh-ins was one record, and the simulator judges those days so: a reading whose whole day was deleted and not sent may be back (the app says so), and an edit of one reading was one of all in its day. In three of ten one device was used without an account before, in a third of those in lb, and the question at its sign-in gets either answer. In half of them
  the app is stopped at one of the next writes: it has to ask again, or to be through with it.

What an import, a reset and that question are supposed to do is written down in one place, at the top of `simulator/backups.js`. It is
taken from what the app says to whoever taps the button. What the screen shows right after is held against it, and it counts as an edit
of each record from then on. The quick size plays 20 of these runs. After "Merge them in" what is here already has to be as it was. More
is open in them than in the others: more than one end was right for 8.6% of the records, and the order of a list was sure in 23% of the runs.

A seed always gives the same run. A failure is printed as the few steps that still lead to it, and the command to play
those again:

```
Run 303: rest time is "1005", and should be "1018" (last edit: phone)
The shortest way there (4 of 41 steps; the other device is a browser, 1000 records a page, clocks off by 0 and 0 h):
  1. after 1 s, phone: has a slow connection
 18. after 20 s, phone: set rest time: rest time "1018"
 40. after 1 s, server: is put back to how it was at first
Then: rest time is "90", and should be "1018" (last edit: phone)
```

## Known failures

`known-failures.js` lists what the simulator finds in the sync as it is: the cause, its issue, the step of #502 that is to end it, a short run that shows
it, and how often it came up in the runs 1 to 3000. **There is none**, in any of the three kinds of runs, since imports and resets are written down as edits like
any other. What was one, or was found since, is in `put-right.js` with the shortest run of it, and has to end well.

- **The listed run ends well after your change.** The test fails and says so. `pnpm sim:sync --known` tells whether
  the cause is gone or only looks different now. Gone: take the entry out, so that it counts as new from then on.
  Still there: put the run it printed in the entry.
- **A new failure.** Find the cause. Put it right, or list it with an issue.
- **The quick size** takes a known failure only in the runs its entry names (`quick`). One that comes up in another
  run fails the test: look whether it is the same cause before adding the run.
- **A failed run is recognised** by playing it without each thing the cause needs (without full storage, say) and
  seeing that it ends well. So a new fault that needs the same trouble hides behind a known one; the counts are there
  to show that. A record that is gone though nobody deleted it is never taken for a known failure, and no entry should say `gone`.

## The parts

In `src/apps/client/store/`, with `sync-simulator.test.jsx`:

| File | Holds |
|---|---|
| `simulator/app.js` | All it knows of the app: how it is started and used, and what its screens show. A step that gives a button another way in changes it here |
| `simulator/world.js` | What an app runs in: storage, files, clock, timers and connection, one set for each device |
| `simulator/play.js` | A run: written out from a seed, played, judged and shortened |
| `simulator/history.js` | What every record has to be at the end |
| `simulator/backups.js` | What an import, a reset and the question at a sign-in are supposed to do |
| `simulator/newer.js` | A device that syncs with the one call, for `--beside` and `sync-exchange.test.js` |
| `simulator/known-failures.js` | What goes wrong for now, by cause |
| `simulator/put-right.js` | Runs that went wrong once, by what was wrong: in the app, or in the simulator |
| `simulator/faults.js` | Faults put in on purpose. Each has to be found, or the simulator proves nothing |

**The pretend server** is `src/packages/db/test/pretend-server.ts`, which the app's other sync tests use as well
(`record-server.test-helper.js`). `pretend-server.test.ts` beside it gives it and the real `sync.ts`, on Postgres, the
same random changes, and every answer has to be the same. `SIM_RUNS=600 SIM_FROM=1 node --test
test/pretend-server.test.ts` in `src/packages/db` does more of it. A rule that changes in `sync.ts` changes in both.

## What it does not see

- A second tab of one browser taking over (`e2e/tests/one-tab.spec.ts` does), food, and photos.
- A record too large for a request, one that this version cannot read, and the tour. `store/useStore.edit-list.test.jsx` has those.
- An import of more than the 500 records that go in one request (#470, case 6): every profile here is small. `store/useStore.backup-edits.test.jsx` has it.
- A backup from WebDAV or from the phone's own folder, and one with photos or food in it. The file is read by the app's own code, from there on.
- An edit put back to how it was before it was sent, which the app takes for no edit. Every edit here leaves a text
  of its own.
- Most states of an earlier version's save: `store/old-saves.test.jsx` opens all that releases wrote, and `store/useStore.old-times.test.jsx` has
  what another device edited around the update.
- A browser signed out while it cannot ask a server that was put back: what only that browser had is gone, and it is meant to be ([SYNC.md](SYNC.md), "A
  server put back"). A phone keeps it.
- A browser that loses writes it had confirmed, or clears its storage.
- What nobody could decide, it accepts either way: an edit the app was stopped in, one made within 10 seconds of
  another device's, one made while the clock was being changed.
