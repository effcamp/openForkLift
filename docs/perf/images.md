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

On GitHub, from test releases (seconds; *Build* step, then the whole image job in brackets):

| Image | 0.5.0 | after #213 | this change |
|---|---:|---:|---:|
| API | 46 (71) | 72 (98) | 9 (40) |
| web | 37 (58) | 71 (93) | 24 (45) |
| MCP | 9 (37) | 24 (47) | 10 (33) |

The whole Release workflow: 5 min 36 s for 0.5.0, 7 min 17 s after #213, 5 min 6 s now.

## No build cache on GitHub

Once the installs took seconds, most of the *Build* step was the GitHub Actions cache: importing the
cached layers (about 13 s) and exporting them again with `mode=max` (40 s for the API, 74 s for web,
mostly the web build stage's `node_modules`). A release changes the code, so the layers after the
install were rebuilt anyway. The images now build with `no-cache: true`, which also means every
release's `apk upgrade` takes alpine's current fixes: before, the cache could hand back that layer
from an earlier release until the Node or nginx base image itself changed.

Each image's last stage is now named `runtime` (it was `default` in the API, unnamed elsewhere).
