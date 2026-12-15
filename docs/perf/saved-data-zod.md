# Checking saved data on load

What it costs to check the profile with Zod Mini when it is loaded, pulled or imported
(`apps/gym/frontend/src/lib/saved-data.ts`, issue #186), measured 2026-12-15 against `main` at
`6325fa62b`. The machine was not quiet (1-minute load 3.5 to 9 on 6 CPUs), so the two were measured
in turn and the spread is given.

Opening the app: a production build in Chromium on a 4x slowed CPU, a saved copy with 600 workouts
(12,000 sets), from navigation until the first screen has text. Median of 12 loads (lowest to highest).

| ms | main | checked | |
|---|---|---|---|
| First run | 386 (358 to 508) | 423 (376 to 469) | +37 |
| Second run | 423 (363 to 526) | 460 (394 to 562) | +37 |

The check itself takes 15 ms the first time and 3.5 ms once warm, in Node on the same 600 workouts.
Before plain set rows were looked over without Zod (`flatFirst`), that was 24 and 15 ms, and opening
the app took 88 ms longer than `main`.

| KB | main | checked | |
|---|---|---|---|
| JS, all files | 42,272.1 | 42,321.7 | +49.6 |
| JS, all files, gzip | 9,504.0 | 9,518.4 | +14.4 |
| Files `index.html` loads, gzip | 683.0 | 694.3 | +11.3 |

`pnpm bench:records` (600 workouts, happy-dom), three runs each:

| ms | main | checked |
|---|---|---|
| First pull, every record | 23.8, 24.9, 24.9 | 27.7, 28.5, 27.7 |
| Pull with nothing new | 1.5, 1.6, 1.5 | 1.5, 1.5, 1.5 |
| Push one edited workout | 15.4, 16.5, 16.4 | 15.5, 16.3, 14.3 |
| Edit a workout in the store | 8.6, 9.6, 9.3 | 9.1, 9.3, 9.0 |

A first pull is 3 to 4 ms slower. The other paths, and the first render and an edit of History, Stats
and Plan, stay within the spread between runs.
