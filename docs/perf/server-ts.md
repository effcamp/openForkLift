# Benchmark: server-ts

2026-12-14, commit `44835a35e`, 6 CPUs, 15.6 GB, Node v26.15.0, TypeScript 7.0.2.

Seconds, wall clock: median (min to max) over the runs shown; load is the 1-minute load average at the start (the bench waits up to 600 s for it to fall below 3 first).

| Group | Task | Median | Min–max | Runs | Load |
|---|---|---:|---:|---:|---:|
| typecheck | typecheck gym-frontend | 0.51 | 0.51–0.52 | 3 | 1.04 |
| typecheck | typecheck nutrition | 0.73 | 0.71–0.74 | 3 | 1.04 |
| typecheck | typecheck db | 0.22 | 0.22–0.22 | 3 | 1.28 |
| typecheck | typecheck all (root) | 1.49 | 1.39–1.73 | 3 | 1.28 |
| lint | lint (root) | 8.02 | 6.53–9.66 | 3 | 2.93 |
| lint | format check (root) | 0.14 | 0.13–0.14 | 3 | 2.94 |
| build | web build (vite) | 0.84 | 0.84–0.85 | 3 | 2.76 |
| test | test gym-frontend (full vitest) | 68.25 | 64.41–72.1 | 2 | 1.67 |
| test | test gym-frontend, one file (lib/backoff.test.js) | 0.51 | 0.51–0.52 | 3 | 2.82 |
| test | test gym-api (node:test + Postgres) | 45.92 | 44.76–47.07 | 2 | 2.82 |
| test | test gym-mcp | 5.29 | 4.35–6.23 | 2 | 2.92 |
| test | test nutrition | 16.64 | 16.29–16.99 | 2 | 2.86 |
| test | test scripts | 0.11 | 0.11–0.11 | 2 | 2.83 |
| apk | APK: build:mobile + assembleSideloadRelease (clean, no daemon) | 38.73 | 38.73–38.73 | 1 | 2.83 |
| docker | image gym-api (no cache) → 326.3 MB | 100.65 | 100.65–100.65 | 1 | 2.9 |
| docker | image gym-web (no cache) → 147.6 MB | 34.86 | 34.86–34.86 | 1 | 0.86 |
| docker | image gym-mcp (no cache) → 296.4 MB | 28.46 | 28.46–28.46 | 1 | 0.87 |

## Web bundle (apps/gym/frontend/dist)

223 files, 42556.1 KB in all. JavaScript: 209 files, 42219.8 KB, 9412.3 KB gzip, 7202.8 KB brotli. CSS: 244.1 KB, 47 KB gzip.

Largest JavaScript files:

- `dist/assets/it-DrKuui9q.js`: 2042.2 KB
- `dist/assets/en-Brspbl3s.js`: 1740.7 KB
- `dist/assets/cs-BZTnigyB.js`: 1651 KB
- `dist/assets/hi-se-g5DJJ.js`: 1457.1 KB
- `dist/assets/zh-Btnm-S1B.js`: 1380.8 KB

APK (sideload release, unsigned): 18.87 MB.

CI times not read: no successful Release run of 44835a35e (run a test release on it to get CI times)
