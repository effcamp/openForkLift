# tooling → server-ts

`9ac3cfc92` (2026-12-14) → `44835a35e` (2026-12-14). Wall clock medians on the same machine.

| Task | tooling | server-ts | Change |
|---|---:|---:|---:|
| typecheck gym-frontend | 0.27 s | 0.51 s | +89% |
| typecheck nutrition | 0.71 s | 0.73 s | +3% |
| typecheck db | 0.21 s | 0.22 s | +5% |
| typecheck all (root) | 1.05 s | 1.49 s | +42% |
| lint (root) | 5.98 s | 8.02 s | +34% |
| format check (root) | 0.1 s | 0.14 s | +40% |
| web build (vite) | 1 s | 0.84 s | -16% |
| test gym-frontend (full vitest) | 63.63 s | 68.25 s | +7% |
| test gym-frontend, one file (lib/backoff.test.js) | 0.51 s | 0.51 s | 0% |
| test gym-api (node:test + Postgres) | 43.87 s | 45.92 s | +5% |
| test gym-mcp | 4.31 s | 5.29 s | +23% |
| test nutrition | 16.39 s | 16.64 s | +2% |
| test scripts | 0.1 s | 0.11 s | +10% |
| APK: build:mobile + assembleSideloadRelease (clean, no daemon) | 37.28 s | 38.73 s | +4% |
| image gym-api (no cache) | 96.06 s | 100.65 s | +5% |
| image gym-web (no cache) | 38.05 s | 34.86 s | -8% |
| image gym-mcp (no cache) | 31.54 s | 28.46 s | -10% |

| Size | tooling | server-ts | Change |
|---|---:|---:|---:|
| Web JS (raw) | 42108.5 KB | 42219.8 KB | 0% |
| Web JS (gzip) | 9356.9 KB | 9412.3 KB | +1% |
| Web JS (brotli) | 7132.4 KB | 7202.8 KB | +1% |
| Web CSS (gzip) | 46.5 KB | 47 KB | +1% |
| APK | 18.8 MB | 18.87 MB | 0% |
| image gym-api | 327 MB | 326.3 MB | 0% |
| image gym-web | 147.3 MB | 147.6 MB | 0% |
| image gym-mcp | 296.9 MB | 296.4 MB | 0% |
