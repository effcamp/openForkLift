# Benchmark: food over tRPC, the app (feat/food-query)

2026-12-15, before = `b826655ee` (main), after = this branch. Production builds of both, served side by
side on the dev VM and proxied to one API (Postgres 19, the bundled catalogue, 240 days of diary), with
40 ms added to every API request to stand in for a phone's connection. Pixel 7 emulation, 16 runs each,
taking turns; medians. Only the food requests are counted.

| Step | Requests before | after | Until shown before | after |
|---|---:|---:|---:|---:|
| Open Food, first time on a device | 9 | 2 | 358 ms | 304 ms |
| Open Food again after a restart (from the kept copy) | 8 | 1 | 165 ms | 174 ms |
| Add food | 4 | 1 | 53 ms | 54 ms |
| Search "banana" | 2 | 2 | 791 ms | 790 ms |
| Log 250 ml of water | 5 | 3 | 166 ms | 177 ms |
| Home and straight back to Food | 8 | 0 | 369 ms | 375 ms |

The gain is in requests, which is what costs on a slow connection and what the API has to answer. Times on
screen are about the same: a first open is 54 ms faster, and logging is 11 ms slower, because a log
waits for the day and "eaten together" in one answer, where they came separately. Most of the time
in "Search" is the pause after typing. A batch is as slow as its slowest call; none of the opening
ones takes more than about 4 ms on the server, the check-in included.

| What | Before | After |
|---|---:|---:|
| All JavaScript, gzip | 9,807 KB | 9,806 KB |

The change takes 1,918 lines of app code out and puts 1,167 in.
