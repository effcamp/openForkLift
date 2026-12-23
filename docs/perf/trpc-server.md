# Benchmark: tRPC server (feat/trpc-server)

2026-12-14, before = `49cf84c43` (main), after = this branch. Same VM, Node 26, TypeScript 7.0.2.
Timed by hand (not `scripts/bench.mjs`): other agents kept the load between 3 and 12, so only the
quieter runs are compared, and the load each started at is shown.

| What | Before | After | Change |
|---|---:|---:|---|
| API tests (`apps/gym/api`, `pnpm test`) | 45.4 s, 48.8 s (load 2.6, 3.8); 330 tests | 47.4 s, 48.6 s (load 2.8, 2.9); 346 tests | about the same; 16 new tests |
| API typecheck (`tsc -p .`) | 0.25 to 0.38 s | 0.46 to 0.72 s (load 7) | +0.2 to 0.3 s: tRPC's and Zod's types |
| Lint (root, Oxlint) | 5.7 to 6.4 s | 6.9 to 8.8 s (load 11) | within the noise of the load |
| API image (`gym-api`, no cache) | 326.3 MB, built in 100 s | 343.1 MB, built in 101 s | +16.8 MB: Zod 8 MB, tRPC 2.7 MB, their type packages |

Request latency, 2,000 sequential requests after 200 warm-up ones, against a test server on the
VM (p50 / p95, ms):

| Request | Before | After |
|---|---:|---:|
| REST `GET /api/config` | 0.15 / 0.33 | 0.13 / 0.36 |
| REST `GET /api/me` | 0.11 / 0.20 | 0.11 / 0.21 |
| REST `GET /api/gym/sync?since=0` | 0.30 / 0.55 | 0.29 / 0.62 |
| tRPC `system.config` | | 0.25 / 0.40 |
| tRPC `auth.me` | | 0.18 / 0.35 |
| tRPC `sync.pull` (gone since #502) | | 0.50 / 0.70 |

The REST routes are unchanged. A tRPC call costs about 0.1 to 0.2 ms more than its REST route
(tRPC's Fetch Request/Response layer and the Zod input check), well under a millisecond.

A first build was 385 MB: `@trpc/server` names TypeScript as a peer, and `pnpm deploy --prod`
installed it (30 MB with its native binary). `pnpm-workspace.yaml` marks that peer optional.
