# Benchmark: slimmer service images

2026-12-15. Before = `79f4978c` (after the repo layout, #213), after = this change. Image sizes are
`docker image inspect` sizes (uncompressed, amd64).

| Image | Before | After |
|---|---:|---:|
| API | 342.0 MB | 279.0 MB (−63 MB, −18%) |
| MCP | 289.5 MB | 273.9 MB (−16 MB) |
| web | 142.5 MB | 142.5 MB |

What the API and MCP images no longer carry:

- **`@electric-sql/pglite` (27 MB)**, an optional peer of drizzle-orm. The lockfile pairs drizzle-orm
  with it because the tests use it, so a `--prod` install still brought it in; the server only talks to
  Postgres through postgres.js.
- **Type declarations and TypeScript sources under `node_modules`** (`@types/*`, `*.d.ts`, zod's
  `src/`), and source maps: Node never loads them (it won't strip types under `node_modules`).
- **Node's C headers** (`/usr/local/include`, 6.6 MB): nothing compiles an addon at run time.

The node binary itself is 140 MB of each Node image; what is left of the API's own files is 15 MB
(63 MB before). The web image is nginx plus the built app (33 MB, most of it the label scanner's
ONNX models and WebAssembly), all of which it serves.

## Build time

The images' frozen installs no longer run pnpm's `minimumReleaseAge` check
(`--config.minimum-release-age=0`). A frozen install can only take what the lockfile names, and that was
checked when the lockfile changed (a dev machine's `pnpm install`, Dependabot's cooldown, the Release
workflow's own install), so the check only asked the registry about every package again. The MCP
install, in a cloud container with a fast registry: 2.1 s with the check, 0.5 s without; on the VM it
was 71 s against 0.4 s (layout.md).

Local builds with `--no-cache` (cloud container, fast network):

| Image | Before | After |
|---|---:|---:|
| API | 11.5 s | 7.4 s |
| MCP | 9.2 s | 6.6 s |
| web | 21.0 s | 17.5 s |

On GitHub (the Release workflow's *Build* step):

| Image | 0.5.0 | after #213 | this change |
|---|---:|---:|---:|
| API | 46 s | 72 s | GITHUB_API |
| web | 37 s | 71 s | GITHUB_WEB |
| MCP | 9 s | 24 s | GITHUB_MCP |

## Base image fixes on every release

Each image's last stage is now named `runtime`, and the Release workflow builds it with
`no-cache-filters: runtime`. Before, the GitHub Actions cache could hand back the `apk upgrade` layer
from an earlier release, so a release could ship without alpine's newest fixes until the Node or nginx
base image itself changed. The install and build stages still come from the cache.
