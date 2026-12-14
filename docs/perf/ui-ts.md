# Benchmark: ui-ts

2026-12-14, commit `130a3d8d8`, 6 CPUs, 15.6 GB, Node v26.15.0, TypeScript 7.0.2.

Seconds, wall clock: median (min to max) over the runs shown; load is the 1-minute load average at the start (the bench waits up to 600 s for it to fall below 3 first).

| Group | Task | Median | Min–max | Runs | Load |
|---|---|---:|---:|---:|---:|
| typecheck | typecheck gym-frontend | 0.62 | 0.58–0.62 | 3 | 2.87 |
| typecheck | typecheck nutrition | 0.73 | 0.7–0.73 | 3 | 2.87 |
| typecheck | typecheck db | 0.22 | 0.21–0.22 | 3 | 2.87 |
| typecheck | typecheck all (root) | 1.51 | 1.48–1.52 | 3 | 2.87 |
| lint | lint (root) | 8.76 | 7.01–9.2 | 3 | 2.85 |
| lint | format check (root) | 0.16 | 0.16–0.16 | 3 | 2.79 |
| build | web build (vite) | 0.83 | 0.82–0.86 | 3 | 2.79 |
| test | test gym-frontend (full vitest) | 76.01 | 65.06–86.97 | 2 | 2.26 |
| test | test gym-frontend, one file (lib/backoff.test.js) | 0.52 | 0.51–0.53 | 3 | 2.85 |
| test | test gym-api (node:test + Postgres) | 46.06 | 45.18–46.94 | 2 | 2.85 |
| test | test gym-mcp | 4.62 | 4.33–4.91 | 2 | 2.78 |
| test | test nutrition | 17.06 | 16.87–17.25 | 2 | 2.71 |
| test | test scripts | 0.11 | 0.11–0.11 | 2 | 2.82 |
| apk | APK: build:mobile + assembleSideloadRelease (clean, no daemon) | 37.41 | 37.41–37.41 | 1 | 2.82 |
| docker | image gym-api (no cache) → 326.3 MB | 98.34 | 98.34–98.34 | 1 | 2.87 |
| docker | image gym-web (no cache) → 147.6 MB | 30.97 | 30.97–30.97 | 1 | 0.77 |
| docker | image gym-mcp (no cache) → 296.4 MB | 28.22 | 28.22–28.22 | 1 | 0.7 |

## Web bundle (apps/gym/frontend/dist)

223 files, 42559.8 KB in all. JavaScript: 209 files, 42223.4 KB, 9414.4 KB gzip, 7204.6 KB brotli. CSS: 244.1 KB, 47 KB gzip.

Largest JavaScript files:

- `dist/assets/it-DrKuui9q.js`: 2042.2 KB
- `dist/assets/en-Brspbl3s.js`: 1740.7 KB
- `dist/assets/cs-BZTnigyB.js`: 1651 KB
- `dist/assets/hi-se-g5DJJ.js`: 1457.1 KB
- `dist/assets/zh-Btnm-S1B.js`: 1380.8 KB

APK (sideload release, unsigned): 18.87 MB.

CI times not read: no successful Release run of 130a3d8d8 (run a test release on it to get CI times)
