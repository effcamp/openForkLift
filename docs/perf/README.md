# Performance benchmarks

`scripts/bench.mjs` times the developer loop (type checks, lint, format checks, builds, tests, the
APK and the service images), measures the web bundle, the APK and the images, and reads the newest
successful Release run's job times from GitHub. Each tooling change reruns it, so before and after
numbers come from the same commands on the same machine.

```sh
ANDROID_HOME=/opt/android-sdk node scripts/bench.mjs --label <name>     # everything (~15 min)
node scripts/bench.mjs --label <name> --only typecheck,lint --runs 5     # just some groups
node scripts/bench.mjs --label <name> --skip apk,docker                  # leave out the heavy ones
```

`node scripts/bench-compare.mjs <before> <after>` prints a before/after table of two runs.
`--root <dir>` measures another checkout (a worktree on an older commit, say) with this script.

Groups: `typecheck`, `lint`, `build`, `test`, `apk`, `docker`, `ci`. Results go to
`docs/perf/<label>.json` (all the numbers; `--label` is required) and `docs/perf/<label>.md` (a table). `--out <dir>`
writes them elsewhere, for a run you don't mean to keep.

How to read them:

- Times are wall clock: the median of a few runs after one untimed warm-up (the slow tasks run once
  or twice with no warm-up). Before each task the bench waits, up to 10 minutes, for the 1-minute
  load average to fall below half the CPUs (`--settle`, `--settle-max`), and each row keeps the
  load it started with: a row that started under load from other work is not comparable.
- Type checks, lint and format checks run through the root or package `pnpm` scripts, so they
  measure what a developer types. The `lint` group times the root `lint` and `format:check`
  scripts and says "not set up" while there are none.
- The APK row is the release path without signing: `build:mobile`, then Gradle from `clean` with
  `--no-daemon`. Gradle's own caches stay warm, so it is not a first-ever build.
- Image rows build with `--no-cache` and report the image size; the bench images are removed after.
- The CI section is GitHub's timing of a successful manual Release run of the measured commit; with
  none (most commits), the report says so. A test release of a branch gives one.
- Rows that started above the load threshold anyway (the wait ran out) are marked noisy.

Single write-ups: [layout.md](layout.md) (the repo layout), [images.md](images.md) (slimmer service images),
[hidden-exercises.md](hidden-exercises.md) (what hiding exercises costs to sync),
[exercise-catalogue.md](exercise-catalogue.md) (the catalogue served by the API: bundle, first draw, download).

## Runs

| Label | Date | Commit | What it measures |
|---|---|---|---|
| [baseline](baseline.md) | 2026-12-14 | `a4ad09058` | `main` at the 0.1.0 release, before the dependency bumps (#119 to #129): TypeScript 7 (`tsc`) checks the `.ts` files only; no linter or formatter |
| [tooling](tooling.md) | 2026-12-14 | `9ac3cfc92` | Oxlint (type-aware) + Biome + `tsc` 7 in every package (chore/oxlint-biome), on `main` after the dependency bumps; [compared with baseline](baseline-vs-tooling.md) |
| [server-ts](server-ts.md) | 2026-12-14 | `44835a35e` | Phase 2 midway: the API, the MCP server and test-postgres all TypeScript, and the app-logic and screens passes under way; [compared with tooling](tooling-vs-server-ts.md) |
| [ui-ts](ui-ts.md) | 2026-12-14 | `130a3d8d8` | Phase 2 pass C done: every gym view and component TypeScript (#139 to #162); [compared with tooling](tooling-vs-ui-ts.md) |
| [logic-ts](logic-ts.md) | 2026-12-15 | `e97145ac6` | Phase 2 done: the gym app's libraries and stores TypeScript too, stopgap casts removed (#138 to #187); [compared with tooling](tooling-vs-logic-ts.md) |
| [gym-query](gym-query.md) | 2026-12-15 | `af65552ff` + branch | The gym records read through TanStack Query and synced over tRPC: sync, store and screen timings (`pnpm bench:records`, not `bench.mjs`) and bundle size |
| [saved-data-zod](saved-data-zod.md) | 2026-12-15 | `6325fa62b` + branch | Checking the profile with Zod Mini when it is loaded, pulled or imported: opening the app, sync and screen timings, bundle size |
