# Benchmark: baseline

2026-12-14, commit `a4ad09058`, 6 CPUs, 15.6 GB, Node v26.15.0, TypeScript 7.0.2.

Seconds, wall clock: median (min to max) over the runs shown; load is the 1-minute load average at the start (the bench waits up to 600 s for it to fall below 3 first).

| Group | Task | Median | Min–max | Runs | Load |
|---|---|---:|---:|---:|---:|
| typecheck | typecheck gym-frontend | 0.27 | 0.26–0.28 | 3 | 0.17 |
| typecheck | typecheck nutrition | 0.73 | 0.73–0.77 | 3 | 0.17 |
| typecheck | typecheck db | 0.22 | 0.21–0.24 | 3 | 0.72 |
| typecheck | typecheck all (root) | n/a | no root typecheck script | | |
| lint | lint (root) | n/a | not set up | | |
| lint | format check (root) | n/a | not set up | | |
| build | web build (vite) | 1 | 0.98–1.06 | 3 | 0.72 |
| test | test gym-frontend (full vitest) | 82.57 | 80.73–84.4 | 2 | 2.24 |
| test | test gym-frontend, one file (lib/backoff.test.js) | 1.39 | 1.38–1.4 | 3 | 2.86 |
| test | test gym-api (node:test + Postgres) | 43.42 | 42.76–44.07 | 2 | 2.95 |
| test | test gym-mcp | 4.8 | 4.62–4.98 | 2 | 2.84 |
| test | test nutrition | 17.34 | 16.88–17.8 | 2 | 2.8 |
| test | test scripts | 0.11 | 0.1–0.11 | 2 | 2.84 |
| apk | APK: build:mobile + assembleSideloadRelease (clean, no daemon) | 40.33 | 40.33–40.33 | 1 | 2.84 |
| docker | image gym-api (no cache) → 325.2 MB | 95.86 | 95.86–95.86 | 1 | 2.81 |
| docker | image gym-web (no cache) → 147.3 MB | 39.34 | 39.34–39.34 | 1 | 0.71 |
| docker | image gym-mcp (no cache) → 297 MB | 28.96 | 28.96–28.96 | 1 | 1.43 |

## Web bundle (apps/gym/frontend/dist)

164 files, 42412.5 KB in all. JavaScript: 151 files, 42079.4 KB, 9350.3 KB gzip, 7128.5 KB brotli. CSS: 244.1 KB, 46.5 KB gzip.

Largest JavaScript files:

- `dist/assets/index-D5vMyLpA.js`: 2539.9 KB
- `dist/assets/it-DrKuui9q.js`: 2042.2 KB
- `dist/assets/en-Brspbl3s.js`: 1740.7 KB
- `dist/assets/cs-BZTnigyB.js`: 1651 KB
- `dist/assets/hi-se-g5DJJ.js`: 1457.1 KB

APK (sideload release, unsigned): 18.65 MB.

## Last Release run on GitHub ([49325780171](https://github.com/effcamp/openForkLift/actions/runs/49325780171), `a4ad09058`)

Wall time 388 s.

| Job | Seconds |
|---|---:|
| plan | 13 |
| checks (gym-api) | 110 |
| checks (gym-mcp) | 33 |
| checks (gym-frontend typecheck) | 21 |
| checks (gym-frontend 1/4) | 76 |
| checks (gym-frontend 2/4) | 90 |
| checks (gym-frontend 3/4) | 63 |
| checks (e2e) | 81 |
| checks (scripts) | 22 |
| checks (nutrition) | 77 |
| checks (gym-frontend 4/4) | 73 |
| image (gym-mcp) | 77 |
| apk (sideload) | 209 |
| image (gym-web) | 82 |
| image (gym-api) | 95 |
| publish | 44 |
