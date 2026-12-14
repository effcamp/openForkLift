# baseline → tooling

`a4ad09058` (2026-12-14) → `9ac3cfc92` (2026-12-14). Wall clock medians on the same machine.

| Task | baseline | tooling | Change |
|---|---:|---:|---:|
| typecheck gym-frontend | 0.27 s | 0.27 s | 0% |
| typecheck nutrition | 0.73 s | 0.71 s | -3% |
| typecheck db | 0.22 s | 0.21 s | -5% |
| typecheck all (root) | no root typecheck script | 1.05 s |  |
| lint (root) | not set up | 5.98 s |  |
| format check (root) | not set up | 0.1 s |  |
| web build (vite) | 1 s | 1 s | 0% |
| test gym-frontend (full vitest) | 82.57 s | 63.63 s | -23% |
| test gym-frontend, one file (lib/backoff.test.js) | 1.39 s | 0.51 s | -63% (2.7× faster) |
| test gym-api (node:test + Postgres) | 43.42 s | 43.87 s | +1% |
| test gym-mcp | 4.8 s | 4.31 s | -10% |
| test nutrition | 17.34 s | 16.39 s | -5% |
| test scripts | 0.11 s | 0.1 s | -9% |
| APK: build:mobile + assembleSideloadRelease (clean, no daemon) | 40.33 s | 37.28 s | -8% |
| image gym-api (no cache) | 95.86 s | 96.06 s | 0% |
| image gym-web (no cache) | 39.34 s | 38.05 s | -3% |
| image gym-mcp (no cache) | 28.96 s | 31.54 s | +9% |

| Size | baseline | tooling | Change |
|---|---:|---:|---:|
| Web JS (raw) | 42079.4 KB | 42108.5 KB | 0% |
| Web JS (gzip) | 9350.3 KB | 9356.9 KB | 0% |
| Web JS (brotli) | 7128.5 KB | 7132.4 KB | 0% |
| Web CSS (gzip) | 46.5 KB | 46.5 KB | 0% |
| APK | 18.65 MB | 18.8 MB | +1% |
| image gym-api | 325.2 MB | 327 MB | +1% |
| image gym-web | 147.3 MB | 147.3 MB | 0% |
| image gym-mcp | 297 MB | 296.9 MB | 0% |
