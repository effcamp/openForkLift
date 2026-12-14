# Benchmark: tooling

2026-12-14, commit `9ac3cfc92`, 6 CPUs, 15.6 GB, Node v26.15.0, TypeScript 7.0.2.

Seconds, wall clock: median (min to max) over the runs shown; load is the 1-minute load average at the start (the bench waits up to 600 s for it to fall below 3 first).

| Group | Task | Median | Min–max | Runs | Load |
|---|---|---:|---:|---:|---:|
| typecheck | typecheck gym-frontend | 0.27 | 0.27–0.27 | 3 | 2.87 |
| typecheck | typecheck nutrition | 0.71 | 0.7–0.75 | 3 | 2.87 |
| typecheck | typecheck db | 0.21 | 0.21–0.21 | 3 | 2.87 |
| typecheck | typecheck all (root) | 1.05 | 1.02–1.06 | 3 | 2.87 |
| lint | lint (root) | 5.98 | 5.78–6.05 | 3 | 2.96 |
| lint | format check (root) | 0.1 | 0.1–0.1 | 3 | 2.88 |
| build | web build (vite) | 1 | 1–1 | 3 | 2.88 |
| test | test gym-frontend (full vitest) | 63.63 | 63.63–63.63 | 2 | 1.89 |
| test | test gym-frontend, one file (lib/backoff.test.js) | 0.51 | 0.51–0.51 | 3 | 2.77 |
| test | test gym-api (node:test + Postgres) | 43.87 | 42.81–44.92 | 2 | 2.71 |
| test | test gym-mcp | 4.31 | 4.09–4.52 | 2 | 2.81 |
| test | test nutrition | 16.39 | 16.32–16.45 | 2 | 2.76 |
| test | test scripts | 0.1 | 0.1–0.1 | 2 | 2.96 |
| apk | APK: build:mobile + assembleSideloadRelease (clean, no daemon) | 37.28 | 37.28–37.28 | 1 | 2.96 |
| docker | image gym-api (no cache) → 327 MB | 96.06 | 96.06–96.06 | 1 | 2.87 |
| docker | image gym-web (no cache) → 147.3 MB | 38.05 | 38.05–38.05 | 1 | 0.76 |
| docker | image gym-mcp (no cache) → 296.9 MB | 31.54 | 31.54–31.54 | 1 | 0.66 |

## Web bundle (apps/gym/frontend/dist)

164 files, 42441.6 KB in all. JavaScript: 151 files, 42108.5 KB, 9356.9 KB gzip, 7132.4 KB brotli. CSS: 244.1 KB, 46.5 KB gzip.

Largest JavaScript files:

- `dist/assets/index-C3A_LM-n.js`: 2540.5 KB
- `dist/assets/it-DrKuui9q.js`: 2042.2 KB
- `dist/assets/en-Brspbl3s.js`: 1740.7 KB
- `dist/assets/cs-BZTnigyB.js`: 1651 KB
- `dist/assets/hi-se-g5DJJ.js`: 1457.1 KB

APK (sideload release, unsigned): 18.8 MB.

CI times not read: no successful Release run of 9ac3cfc92 (run a test release on it to get CI times)
