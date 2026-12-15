# Benchmark: logic-ts

2026-12-15, commit `e97145ac6`, 6 CPUs, 15.6 GB, Node v26.15.0, TypeScript 7.0.2.

Seconds, wall clock: median (min to max) over the runs shown; load is the 1-minute load average at the start (the bench waits up to 600 s for it to fall below 3 first).

| Group | Task | Median | Min–max | Runs | Load |
|---|---|---:|---:|---:|---:|
| typecheck | typecheck gym-frontend | 1.1 | 1.07–1.11 | 3 | 2.81 |
| typecheck | typecheck nutrition | 0.72 | 0.7–0.72 | 3 | 2.82 |
| typecheck | typecheck db | 0.22 | 0.21–0.23 | 3 | 2.9 |
| typecheck | typecheck all (root) | 1.92 | 1.91–2.07 | 3 | 2.9 |
| lint | lint (root) | 4.49 | 4.46–4.81 | 3 | 2.97 |
| lint | format check (root) | 0.2 | 0.2–0.21 | 3 | 2.85 |
| build | web build (vite) | 0.86 | 0.85–0.86 | 3 | 2.85 |
| test | test gym-frontend (full vitest) | 69.6 | 65.27–73.93 | 2 | 1.74 |
| test | test gym-frontend, one file (lib/backoff.test.js) | 0.52 | 0.5–0.52 | 3 | 2.8 |
| test | test gym-api (node:test + Postgres) | 45.97 | 44.4–47.54 | 2 | 2.66 |
| test | test gym-mcp | 4.68 | 4.37–5 | 2 | 2.81 |
| test | test nutrition | 16.6 | 16.16–17.04 | 2 | 2.82 |
| test | test scripts | 0.1 | 0.1–0.1 | 2 | 2.76 |
| apk | APK: build:mobile + assembleSideloadRelease (clean, no daemon) | 39.92 | 39.92–39.92 | 1 | 2.76 |
| docker | image gym-api (no cache) → 326.3 MB | 100.29 | 100.29–100.29 | 1 | 2.79 |
| docker | image gym-web (no cache) → 147.6 MB | 30.09 | 30.09–30.09 | 1 | 0.84 |
| docker | image gym-mcp (no cache) → 296.7 MB | 25.92 | 25.92–25.92 | 1 | 0.64 |

## Web bundle (apps/gym/frontend/dist)

223 files, 42561.9 KB in all. JavaScript: 209 files, 42225.5 KB, 9415.6 KB gzip, 7205.6 KB brotli. CSS: 244.1 KB, 47 KB gzip.

Largest JavaScript files:

- `dist/assets/it-DrKuui9q.js`: 2042.2 KB
- `dist/assets/en-Brspbl3s.js`: 1740.7 KB
- `dist/assets/cs-BZTnigyB.js`: 1651 KB
- `dist/assets/hi-se-g5DJJ.js`: 1457.1 KB
- `dist/assets/zh-Btnm-S1B.js`: 1380.8 KB

APK (sideload release, unsigned): 18.87 MB.

CI times not read: no successful Release run of e97145ac6 (run a test release on it to get CI times)
