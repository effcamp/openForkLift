# Benchmark: baseline

2026-12-14, commit `a4ad09058`, 6 CPUs, 15.6 GB, Node v26.15.0, TypeScript 7.0.2.

Seconds, wall clock: median (min to max) over the runs shown; load is the 1-minute load average at the start (the bench waits up to 600 s for it to fall below 3 first).

| Group | Task | Median | Min–max | Runs | Load |
|---|---|---:|---:|---:|---:|
| typecheck | typecheck gym-frontend | 0.49 | 0.45–0.51 | 3 | 7.6 |
| typecheck | typecheck nutrition | 0.91 | 0.89–0.97 | 3 | 2.98 |
| typecheck | typecheck db | 0.23 | 0.22–0.23 | 3 | 2.98 |
| typecheck | typecheck all (root) | n/a | no root typecheck script | | |
| lint | lint (root) | n/a | not set up | | |
| lint | format check (root) | n/a | not set up | | |
| build | web build (vite) | 1.02 | 1.02–1.02 | 3 | 2.89 |
| test | test gym-frontend (full vitest) | 113.54 | 112.32–114.76 | 2 | 2.89 |
| test | test gym-frontend, one file (lib/backoff.test.js) | 1.43 | 1.01–1.74 | 3 | 2.8 |
| test | test gym-api (node:test + Postgres) | 58.17 | 54.78–61.56 | 2 | 7.21 |
| test | test gym-mcp | 4.92 | 4.69–5.15 | 2 | 2.79 |
| test | test nutrition | 17.13 | 17.13–17.14 | 2 | 2.91 |
| test | test scripts | 0.1 | 0.1–0.11 | 2 | 2.76 |
| apk | APK: build:mobile + assembleSideloadRelease (clean, no daemon) | 43.37 | 43.37–43.37 | 1 | 2.76 |
| docker | image gym-api (no cache) → 325.2 MB | 99.98 | 99.98–99.98 | 1 | 2.94 |
| docker | image gym-web (no cache) → 147.3 MB | 38.28 | 38.28–38.28 | 1 | 1.54 |
| docker | image gym-mcp (no cache) → 297 MB | 27.43 | 27.43–27.43 | 1 | 1.04 |

## Web bundle (apps/gym/frontend/dist)

164 files, 42483.5 KB in all. JavaScript: 151 files, 42150.3 KB, 9373.1 KB gzip, 7147.1 KB brotli. CSS: 244.1 KB, 46.5 KB gzip.

Largest JavaScript files:

- `dist/assets/index-zTuSPNYc.js`: 2593.4 KB
- `dist/assets/it-DrKuui9q.js`: 2042.2 KB
- `dist/assets/en-Brspbl3s.js`: 1740.7 KB
- `dist/assets/cs-BZTnigyB.js`: 1651 KB
- `dist/assets/hi-se-g5DJJ.js`: 1457.1 KB

APK (sideload release, unsigned): 18.65 MB.

## Last Release run on GitHub ([49347848194](https://github.com/effcamp/openForkLift/actions/runs/49347848194), `dcd145d51`)

Wall time 428 s.

| Job | Seconds |
|---|---:|
| plan | 15 |
| checks (gym-frontend 3/4) | 67 |
| checks (e2e) | 66 |
| checks (gym-api) | 138 |
| checks (gym-mcp) | 31 |
| checks (gym-frontend 2/4) | 81 |
| checks (gym-frontend 1/4) | 71 |
| checks (scripts) | 19 |
| checks (gym-frontend typecheck) | 16 |
| checks (gym-frontend 4/4) | 52 |
| checks (nutrition) | 64 |
| apk (sideload) | 212 |
| image (gym-api) | 69 |
| image (gym-web) | 74 |
| image (gym-mcp) | 48 |
| publish | 51 |
