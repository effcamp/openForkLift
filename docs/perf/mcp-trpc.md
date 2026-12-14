# Benchmark: MCP server through tRPC (feat/mcp-trpc)

2026-12-14, before = main after #170, after = this branch. Same VM, Node 26, TypeScript 7.0.2,
load under 2 for both.

| What | Before | After | Change |
|---|---:|---:|---|
| MCP tests (`apps/gym/mcp`, `pnpm test`) | 4.8 s, 4.2 s; 164 tests | 4.4 s, 4.5 s; 168 tests | the same |
| MCP typecheck (`tsc -p .`) | 0.17 to 0.20 s | 0.37 to 0.40 s | +0.2 s: it now checks the api router's types it imports |
| MCP image (`gym-mcp`, no cache) | 296.5 MB, 26.7 s | 296.5 MB, 26.5 s | none: the router is a type import, erased |

The MCP server against a real API on the VM (p50 / p95, ms):

| | Before (REST) | After (tRPC) |
|---|---:|---:|
| cold profile read (`me` + `data`) | 2.19 / 3.77 | 2.73 / 8.44 |
| warm check (`rev`) | 0.21 / 0.43 | 0.39 / 0.61 |
| a `list_routines` call (warm check + tool) | 0.28 / 0.43 | 0.42 / 0.63 |

Each call costs about 0.2 ms more over tRPC (its Request/Response layer on the server and the
envelope), as measured for the app's procedures in trpc-server.md. A tool call stays well under a
millisecond on top of what the assistant itself takes.
