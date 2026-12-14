# tooling → ui-ts

`9ac3cfc92` (2026-12-14) → `130a3d8d8` (2026-12-14). Wall clock medians on the same machine.

| Task | tooling | ui-ts | Change |
|---|---:|---:|---:|
| typecheck gym-frontend | 0.27 s | 0.62 s | +130% (2.3× slower) |
| typecheck nutrition | 0.71 s | 0.73 s | +3% |
| typecheck db | 0.21 s | 0.22 s | +5% |
| typecheck all (root) | 1.05 s | 1.51 s | +44% |
| lint (root) | 5.98 s | 8.76 s | +46% |
| format check (root) | 0.1 s | 0.16 s | +60% |
| web build (vite) | 1 s | 0.83 s | -17% |
| test gym-frontend (full vitest) | 63.63 s | 76.01 s | +19% |
| test gym-frontend, one file (lib/backoff.test.js) | 0.51 s | 0.52 s | +2% |
| test gym-api (node:test + Postgres) | 43.87 s | 46.06 s | +5% |
| test gym-mcp | 4.31 s | 4.62 s | +7% |
| test nutrition | 16.39 s | 17.06 s | +4% |
| test scripts | 0.1 s | 0.11 s | +10% |
| APK: build:mobile + assembleSideloadRelease (clean, no daemon) | 37.28 s | 37.41 s | 0% |
| image gym-api (no cache) | 96.06 s | 98.34 s | +2% |
| image gym-web (no cache) | 38.05 s | 30.97 s | -19% |
| image gym-mcp (no cache) | 31.54 s | 28.22 s | -11% |

| Size | tooling | ui-ts | Change |
|---|---:|---:|---:|
| Web JS (raw) | 42108.5 KB | 42223.4 KB | 0% |
| Web JS (gzip) | 9356.9 KB | 9414.4 KB | +1% |
| Web JS (brotli) | 7132.4 KB | 7204.6 KB | +1% |
| Web CSS (gzip) | 46.5 KB | 47 KB | +1% |
| APK | 18.8 MB | 18.87 MB | 0% |
| image gym-api | 327 MB | 326.3 MB | 0% |
| image gym-web | 147.3 MB | 147.6 MB | 0% |
| image gym-mcp | 296.9 MB | 296.4 MB | 0% |
