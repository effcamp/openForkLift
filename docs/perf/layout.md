# Benchmark: the repo layout (#213) and the settings check (#214)

2026-12-15, the same VM (6 CPUs, Node 26.15, TypeScript 7.0.2). Before = `af9a75a8c` (0.5.0's code),
after = `c71d90084` (#247 to #258). Seconds are medians.

| Task | Before | After |
|---|---:|---:|
| typecheck, the app | 1.74 | 1.77 |
| typecheck, food | 0.64 | 0.65 |
| typecheck, all packages | 3.04 | 3.42 (two more packages: `core`, `env`) |
| lint | 5.48 | 5.56 |
| web build | 0.65 | 0.65 |
| app tests, full run | 66.3 | 62.9, and `core` by itself 3.7 |
| one test file of the training rules | 0.43 | 0.44 |
| API tests | 49.9 | 50.9 (six more) |
| MCP tests | 5.6 | 5.5 |
| food tests | 15.9 | 15.6 |
| Android build, clean | 38.6 | 39.5 |
| API image, no cache | 107, 342.8 MB | 99, 342.4 MB |
| web image, no cache | 34, 145 MB | 100, 145 MB |
| MCP image, no cache | 28, 296.4 MB | 80, 289.9 MB |

The app is the same size: 1,394 KB of JavaScript (gzip), APK 26.09 MB.

**A change to the training rules** now needs 4 s of tests instead of a minute, since they have their own
package.

**The web and MCP images take longer without a cache.** The time is pnpm asking the registry how old each
package is (`minimumReleaseAge`). `pnpm install` in the image took 71 s for MCP, and 0.4 s with that check
off; the old image used `pnpm deploy`, which took 16 s. It depends on the network: one web build took
241 s. On GitHub the images took 93 s (web), 47 s (MCP) and 98 s (API), against 58, 37 and 71 for
0.5.0. The check stays on.

The Release workflow as a whole took 7 min 17 s as a test release, against 5 min 36 s for 0.5.0. Most of
that is the Android job (224 s against 112 s). The cause was not looked into; the build itself takes the
same time here.
