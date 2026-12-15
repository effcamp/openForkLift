# Benchmark: food over tRPC, the server (feat/food-trpc-server)

2026-12-14, before = `32b508d26` (main), after = this branch. Both API images, run side by side on the
dev VM against one Postgres 19 (a database each), with the bundled catalogue and a day of 20 entries.
400 sequential requests of each kind after 20 warm-up ones, the kinds taking turns so that the other
work on the VM (load 3 to 6) hits them alike. p50 / p95 in ms.

| Request | REST before | REST after | tRPC |
|---|---:|---:|---:|
| A day of the diary | 4.28 / 8.24 | 4.13 / 7.59 | 4.07 / 7.52 |
| The day's targets | 2.07 / 5.20 | 1.87 / 4.54 | 1.88 / 4.55 |
| Search "banana" | 6.49 / 10.69 | 6.57 / 10.53 | 6.47 / 10.24 |
| Settings (`me`) | 1.69 / 4.65 | 1.51 / 4.25 | 1.51 / 4.08 |
| Recent foods | 2.79 / 6.27 | 2.70 / 5.93 | 2.80 / 5.12 |
| Day, targets, settings and recent foods at once | 6.62 / 11.01 (4 requests) | 6.33 / 11.23 (4 requests) | 5.33 / 9.72 (1 batch) |

The REST routes are as fast as before, and a procedure costs the same as its route. The four reads
the Food screen opens with are one request instead of four, about 1 ms less on the VM itself; over
a phone's connection the saved requests count for more.

| What | Before | After |
|---|---:|---:|
| API image | 343.1 MB | 343.2 MB |
| Nutrition bundle (`api.mjs`) | 1,636 KB | 1,661 KB |
| API tests | 348 | 355, in about 48 s |
| Nutrition tests | 397 | 397, in 18.7 s |
