# Gym records on TanStack Query

What it costs to read the training log through TanStack Query hooks over the store
(`apps/gym/frontend/src/store/gym-records.ts`) and to sync it over tRPC (`src/lib/sync-transport.ts`), measured 2026-12-15 against `main` at
`af65552ff`. The TanStack DB trial (#102) was compared with this setup: docs/perf/tanstack-db.md.

```sh
cd apps/gym/frontend && BENCH_OUT=/tmp/x.json pnpm bench:records
```

The bench (`src/store/gym-records.bench.tsx`) uses 600 workouts, happy-dom and a stubbed `fetch`, so
there is no network or database in it. It shows what the app's own code costs; a phone is
slower. Each number is the median of 5 runs, taken in turn on a quiet machine
(1-minute load below 2.5 on 6 CPUs); in brackets, the lowest and highest run.

| ms | main | Query hooks | Query hooks + sync over tRPC |
|---|---|---|---|
| First pull, every record | 23.38 (23.15 to 24.18) | 23.36 (23.02 to 24.25) | 23.58 (23.36 to 23.87) |
| Pull with nothing new | 1.31 (1.29 to 1.42) | 1.33 (1.31 to 1.40) | 1.46 (1.42 to 1.53) |
| Push one edited workout | 15.34 (15.27 to 15.83) | 15.22 (15.03 to 15.41) | 15.28 (15.12 to 15.56) |
| Edit a workout in the store | 8.65 (8.39 to 8.89) | 9.10 (8.56 to 9.12) | 8.69 (8.59 to 9.07) |
| History, first render | 11.53 (11.32 to 12.17) | 11.44 (11.00 to 12.43) | 11.26 (11.14 to 13.99) |
| History, an edit until drawn | 11.22 (11.13 to 11.51) | 11.02 (10.82 to 11.37) | 11.38 (10.91 to 11.48) |
| Stats, first render | 72.78 (71.56 to 74.42) | 71.95 (70.14 to 73.41) | 72.49 (71.11 to 75.65) |
| Stats, an edit until drawn | 60.63 (59.41 to 61.94) | 61.24 (60.13 to 61.45) | 60.76 (60.40 to 61.29) |
| Plan, first render | 1.64 (1.58 to 1.69) | 1.76 (1.74 to 1.81) | 1.81 (1.77 to 1.81) |
| Plan, an edit until drawn | 10.82 (10.60 to 10.94) | 10.86 (10.44 to 11.04) | 10.89 (10.76 to 10.93) |

No difference stands out from the spread between runs, except two small ones: Plan's first render (+0.1 to 0.2 ms, the hooks) and a
pull with nothing new (+0.15 ms, the tRPC client).

| | main | Query hooks | Query hooks + sync over tRPC |
|---|---|---|---|
| Frontend tests | 7,615 | 7,622 | 7,626 |
| JS, all files (KB) | 42,294.8 | 42,294.7 | 42,295.0 |
| JS, all files, gzip (KB) | 9,420.8 | 9,420.8 | 9,421.0 |
| Files `index.html` loads, gzip (KB) | 676.3 | 676.3 | 676.4 |

TanStack Query itself was already in the app (#194), so its size is not in these numbers.
