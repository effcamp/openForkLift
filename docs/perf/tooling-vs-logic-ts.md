# tooling → logic-ts

`9ac3cfc92` (2026-12-14) → `e97145ac6` (2026-12-15). Wall clock medians on the same machine.

| Task | tooling | logic-ts | Change |
|---|---:|---:|---:|
| typecheck gym-frontend | 0.27 s | 1.1 s | +307% (4.1× slower) |
| typecheck nutrition | 0.71 s | 0.72 s | +1% |
| typecheck db | 0.21 s | 0.22 s | +5% |
| typecheck all (root) | 1.05 s | 1.92 s | +83% |
| lint (root) | 5.98 s | 4.49 s | -25% |
| format check (root) | 0.1 s | 0.2 s | +100% (2.0× slower) |
| web build (vite) | 1 s | 0.86 s | -14% |
| test gym-frontend (full vitest) | 63.63 s | 69.6 s | +9% |
| test gym-frontend, one file (lib/backoff.test.js) | 0.51 s | 0.52 s | +2% |
| test gym-api (node:test + Postgres) | 43.87 s | 45.97 s | +5% |
| test gym-mcp | 4.31 s | 4.68 s | +9% |
| test nutrition | 16.39 s | 16.6 s | +1% |
| test scripts | 0.1 s | 0.1 s | 0% |
| APK: build:mobile + assembleSideloadRelease (clean, no daemon) | 37.28 s | 39.92 s | +7% |
| image gym-api (no cache) | 96.06 s | 100.29 s | +4% |
| image gym-web (no cache) | 38.05 s | 30.09 s | -21% |
| image gym-mcp (no cache) | 31.54 s | 25.92 s | -18% |

| Size | tooling | logic-ts | Change |
|---|---:|---:|---:|
| Web JS (raw) | 42108.5 KB | 42225.5 KB | 0% |
| Web JS (gzip) | 9356.9 KB | 9415.6 KB | +1% |
| Web JS (brotli) | 7132.4 KB | 7205.6 KB | +1% |
| Web CSS (gzip) | 46.5 KB | 47 KB | +1% |
| APK | 18.8 MB | 18.87 MB | 0% |
| image gym-api | 327 MB | 326.3 MB | 0% |
| image gym-web | 147.3 MB | 147.6 MB | 0% |
| image gym-mcp | 296.9 MB | 296.7 MB | 0% |

## What it means

Phase 2 (the TypeScript conversion) is done: the API, the MCP server, every gym screen and every
gym library and store module are TypeScript (pass B ended with #187). `tooling` is the start of
Phase 2; `logic-ts` is `main` once it was done.

- **Type checking the app got slower, and it is still about a second.** At `tooling`, `tsc` 7 had
  only a handful of `.ts` files in the gym frontend to check; now it checks all of them (about 1,500),
  in 1.1 s.
- **Lint is faster** (6.0 s → 4.5 s): typed code gives the type-aware rules less to chase. The lint
  baseline, the known problems lint tolerates, went from 9,588 to 6,019.
- **Tests, builds, the APK and the images are within noise** (± 10 %, single runs for the slow ones).
  The gym-web and gym-mcp images built faster this time; nothing in Phase 2 explains that, so read it
  as noise.
- **What ships is the same size.** TypeScript types are erased at build time: the web bundle is +1 %
  gzipped (features that landed meanwhile), the APK and images are unchanged.
