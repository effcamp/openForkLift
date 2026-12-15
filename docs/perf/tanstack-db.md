# TanStack DB trial on the gym records

The A/B spike of #102, run 2026-12-15 against `main` at `6325fa62b`: the gym records on TanStack DB
(`@tanstack/db` and `@tanstack/react-db` 1.0.0-rc.1.7, `@tanstack/offline-transactions` 1.2.1) beside
the current setup, Query hooks over the store with our own per-record sync (docs/perf/gym-query.md).
rc.1.8 was the latest, but younger than the week pnpm waits.

**Result: no-go.** It misses the bar of #102 on bundle size, speed, offline behaviour and maturity.
Fred decided the same day to stay on Query and the store (PLAN.md decision 14).
The trial's code was not merged; it is at commit [`0986d803b`](https://github.com/effcamp/openForkLift/tree/0986d803b), and the file names under
*What was built* are from there.

## What was built

- **Screens on DB** (`VITE_DATA_LAYER=db`): `store/gym-records.db.ts` takes the place of
  `store/gym-records.ts`. No screen changed. The store still holds the truth.
- **Sync on DB**: `lib/record-sync.db.ts` does the per-record sync with a DB collection and DB's own
  offline outbox, over the same server and wire. It is not wired into the app.
- **The same scenarios for both**: `store/data-layer.scenarios.test.ts`.

## Against the bar

| Bar (#102) | Result | |
|---|---|---|
| Every offline scenario correct | 3 of 11 fail on DB, 0 on the store | no |
| At most 25 KB gzip more | 68 KB more for the screens, 78 KB with the outbox | no |
| No p95 regression over 10% | An edit until painted: p95 14 to 66% slower | no |
| At least 30% fewer lines, sync tests carry over | Not shown: see *Code* | no |
| A stable 1.0 | Release candidate | no |
| No server change | None needed | yes |

## Offline

| Scenario | Store | DB |
|---|---|---|
| An edit and its undo are there at once | pass | pass |
| Offline, killed, restarted, reconnected: every edit arrives once | pass | pass |
| Killed in the same turn as the edit | pass | **lost**: the outbox saves just after, not during |
| The server's answer is lost: not applied twice | pass | pass |
| Two devices edit one record: the later edit wins | pass | pass |
| A device clock an hour ahead, also after a restart | pass | pass |
| A pull while an edit waits | pass | pass |
| Session ended (401), then signed in again | pass | pass, with the default retry rule overridden |
| 30 offline edits of one note | 1 request | 30 requests |
| A second tab's offline edit, then a reload of it | pass | **lost**: only one tab has an outbox ([#2464](https://github.com/TanStack/db/issues/2464)) |
| Device storage full | pass | **the edit disappears** from the screen |

The three failures could be worked around with code of our own around the outbox, which is the code
DB was meant to remove. Also open upstream: a tab never takes over the outbox when the first one closes
([#2463](https://github.com/TanStack/db/issues/2463)), and one failed removal stops the outbox until a
restart ([#2526](https://github.com/TanStack/db/issues/2526)).

## Speed

A production build in Chromium with the CPU slowed 4 times, 600 workouts. Median of 4 runs taken in
turn (lowest to highest), and the median p95:

| ms | Query | DB |
|---|---|---|
| Cold start to Home | 234 (203 to 286); p95 320 | 279 (271 to 298); p95 366 |
| Open History | 39 (37 to 53); p95 49 | 48 (45 to 61); p95 55 |
| Open Stats | 193 (190 to 258); p95 220 | 204 (200 to 249); p95 251 |
| Open Plan | 30 (27 to 37); p95 45 | 57 (55 to 70); p95 75 |
| Edit until painted, History | 45 (40 to 50); p95 59 | 63 (61 to 75); p95 67 |
| Edit until painted, Stats | 175 (174 to 195); p95 191 | 208 (192 to 245); p95 267 |
| Edit until painted, Plan | 36 (33 to 40); p95 41 | 58 (55 to 77); p95 68 |

`pnpm bench:records`, median of 5 runs:

| ms | Query | DB |
|---|---|---|
| First pull, every record | 23.74 | 26.32 |
| Pull with nothing new | 1.51 | 1.53 |
| Push one edited workout | 15.59 | 16.24 |
| Edit a workout in the store | 9.07 | 17.28 |
| History, first render | 12.09 | 19.15 |
| History, an edit until drawn | 11.29 | 21.97 |
| Stats, first render | 76.10 | 81.84 |
| Stats, an edit until drawn | 65.81 | 70.63 |
| Plan, first render | 1.92 | 8.65 |
| Plan, an edit until drawn | 11.70 | 19.23 |

The machine was not quiet for all of it (1-minute load up to 6.7 on 6 CPUs), so small differences,
such as the pulls and opening Stats, mean little. The edits were slower on DB in every browser run.

- The extra time is DB following the store: after an edit every workout is a new object, and each is
  compared with its row. Writing them all without comparing was no faster (18.6 ms against 17.3).
- Where DB is fast: changing one record directly in a collection took 0.2 ms, against 20 ms for the
  same edit made through the profile document. That needs the records to leave that document.
- Our own edit can be made faster without DB. Of its 28 ms in the browser, copying the whole workout list
  measures about 13 ms and saving the profile about 12 ms. Copying only the workout that changed would save
  most of the first.

## Bundle

| gzip, KB | Query | DB screens | DB screens + outbox |
|---|---|---|---|
| Files `index.html` loads | 683.0 | 751.2 (+68.2) | 761.0 (+77.9) |
| JS, all files | 9,512.8 | 9,585.8 (+73.0) | 9,595.6 (+82.8) |

Query stays either way: food and the account screens use it.

## Code

| Lines of code, no comments | Now | DB |
|---|---|---|
| Screens' hooks | 71 | 96 |
| Sync engine | 211 in `record-sync.ts`, about 190 in `useStore.ts` | 179 |

The sync rows do not compare like for like. The DB engine leaves out the sync status, a second tab,
full storage, the choice at first sign-in, replacing a profile (import, reset) and a unit switch on
another device, all of which the app needs. The existing sync tests run against the store, so they
were not ported. With the DB screens, the app's suite passes but for 5 tests: 4 check the Query cache
itself, and 1 expects a drag to stop when the routine list is replaced by an equal one, which DB
does not report as a change.

## Consistency

DB would be a third way beside Query (food, account) and the store (settings, the running workout),
not a replacement for either. Outside the hooks, 94 files still read the record lists from the
profile document (291 places), most of them shared calculations. Moving the truth into DB means
changing those too.

## Not tested

A real phone, DB's SQLite storage for Capacitor, the outbox on IndexedDB (the scenarios use its
localStorage adapter, and a stand-in for the browser's tab locks), and DB's incremental queries in
place of the Stats calculations.

## When to look again

Once DB has a stable 1.0 and #2463, #2464 and #2526 are closed. The boundary (`store/gym-records.ts`)
and these scenarios make a second try short.
