# The exercise catalogue as its own package, served by the API (#252)

Measured 2026-12-15 in a cloud container (4 cores), `main` at `55d50ebc` against the branch. The web
build (`pnpm build` in `src/apps/client`), served statically, opened in headless Chromium at a
phone's size with the CPU slowed 4×; first draw = time from navigation until `#root` has content,
median of 9 reloads (warm cache).

| | before | after |
|---|---|---|
| All JS, raw | 5,958,593 B | 5,972,515 B (+0.2 %) |
| All JS, gzip -9 | 1,433,735 B | 1,434,894 B (+0.1 %) |
| Chunk holding the exercise list and muscle model | 1,185,942 B (gzip 147,081) | 1,105,745 B (gzip 112,458) |
| Steps / descriptions chunks | 1,782,464 / 626,027 B | unchanged (renamed `steps-*`, `descriptions-*`) |
| First draw, built-in catalogue | 295 ms | 275 ms |
| First draw, catalogue downloaded earlier (read from IndexedDB) | — | 269 to 332 ms (two runs) |
| Download and store a newer catalogue with its texts (3.5 MB JSON, local server) | — | 189 ms, once, in the background after a sync |

- The muscle model is now compact JSON inside the same chunk instead of an indented `.json` import,
  so the chunk is 80 KB smaller (35 KB gzipped).
- A start that runs a downloaded catalogue reads it from IndexedDB and parses it instead of the
  built-in one (data.js keeps the built-in copy as a string, parsed only when used), so the cost is
  the database read: within the run-to-run noise here. A start with nothing downloaded reads only
  a localStorage key and never opens the database.
- Sync is unchanged: the check is one small query (`exercises.version`, ~80 bytes) per start after
  the first sync that worked; the download happens only when the server's serial is higher.
