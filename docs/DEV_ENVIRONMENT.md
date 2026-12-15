# Dev and test environment

Several agents (and people) work in this repo at the same time, each in its own git worktree under
`.claude/worktrees/` (see CLAUDE.md). This page explains how their dev servers, Docker stacks and tests
stay out of each other's way.

## One command per worktree

```sh
node scripts/worktree.mjs new <name> <type>/<topic> [--install <dirs>|all]
node scripts/worktree.mjs env          # inside a worktree made some other way
node scripts/worktree.mjs list         # worktrees, their port blocks, their running containers
node scripts/worktree.mjs rm <name>    # containers + volumes + worktree + port slot (+ branch if merged)
```

`new` branches from a fresh `origin/main`, then writes a managed block at the top of the worktree's
`.env.local` (gitignored). Anything you write below the block is kept and wins over it.

- The repository has no exercise media (stills and animations), so the app shows a plain tile per
  exercise. To try a private copy you are licensed to use, set `APP_MEDIA_DIR` to a folder with
  `still/` and `clip/`: the gym dev server serves it and `build:mobile` stages it into the app.
  `MEDIA_TARGET` proxies media from a server instead. (`--no-media` is still accepted and does
  nothing.)
- `--install all` runs `pnpm install --frozen-lockfile --prefer-offline` in the new worktree;
  `--install gym-frontend,e2e` installs only those workspace projects and the ones their types come
  from (the app's tRPC client reads the API's) (also `gym`, `nutrition`, `gym-api`,
  `gym-mcp`, `e2e`, `test-postgres`). See [pnpm](#pnpm) for why that's quick.

## pnpm

The repo is one pnpm workspace (`pnpm-workspace.yaml`, one `pnpm-lock.yaml`). Install from the repo
root with `pnpm install`; it installs every app, `e2e/` and `packages/*`.

- **Why pnpm.** pnpm keeps one content-addressed store per machine (`~/.local/share/pnpm/store`) and
  hard-links packages from it into each checkout's `node_modules`. A new worktree's install is mostly
  links: seconds, and close to no extra disk, however many worktrees there are.
- **Getting it.** Node 26 no longer ships Corepack, so install pnpm once with `npm install -g pnpm`. The
  root `package.json` pins the version in `packageManager`; pnpm switches to that version by itself.
- **Enforced.** Every `package.json` has `devEngines.packageManager` set to pnpm, so `npm install`,
  `npm ci`, `npm run` and `npx` fail inside the repo. yarn refuses the `packageManager` field, and the
  root `preinstall` (`scripts/only-pnpm.mjs`) stops anything else. Use `pnpm exec <bin>` for `npx`.
- **Install scripts** are off unless `allowBuilds` in `pnpm-workspace.yaml` allows them. A new
  dependency that wants one makes `pnpm install` fail with `ERR_PNPM_IGNORED_BUILDS`: decide with
  `pnpm approve-builds <pkg>` (or `!<pkg>` to deny), which records it there.
- **Strict `node_modules`.** A package can only import what its own `package.json` declares. If
  something fails with "Cannot find package" after an install, add the dependency to that package.
- **Name clashes.** `pnpm <script>` runs a script unless pnpm has a command of that name: use
  `pnpm run setup` (e2e's Playwright setup) and `pnpm run env` (root), since `pnpm setup` and
  `pnpm env` are pnpm's own.
- **Docker images** install from the same lockfile. Each Dockerfile gets the repo root as an extra
  build context named `workspace` (compose sets `additional_contexts`) and runs `pnpm deploy`, which
  writes a self-contained `node_modules` for that one app. By hand:
  `docker build --build-context workspace=../.. ./api` from `apps/gym`.

## What each worktree gets

**Ports.** The main checkout (slot 0) keeps every app's defaults. Worktree slot _n_ owns
`20000 + 100n` to `20000 + 100n + 99`, at fixed offsets:

| Variable | Offset | Used by |
|---|---|---|
| `WEB_PORT` | +0 | gym web, published by `apps/gym/docker-compose.yml` |
| `GYM_API__PORT` | +2 | gym api run natively (reaches it as `PORT`) |
| `GYM_MCP_PORT` | +3 | gym mcp run directly |
| `GYM_WEB__PORT` | +10 | gym frontend dev server (Vite) |
| `E2E_PORT` | +20 | app under test in `e2e/` (Playwright and the browse recorder) |
| `POSTGRES_PORT` | +30 | a Postgres published to the host, if a stack needs one |

A `SCOPE__NAME` variable reaches that one service as `NAME` (see docs/ENV.md), and `.env` derives
`ORIGIN` from these ports. The main checkout's own defaults for the Compose and e2e ports
(`WEB_PORT=8081`, `E2E_PORT=8090`) are in `.env`, clear of the dev servers. The gaps (+1, +11, +21 to
+23) were the nutrition Next.js app's; they stay free so the other offsets don't move.

The dev, compose and e2e scripts call `ensureWorktreeEnv()` before reading the env files, so a
worktree made some other way (`git worktree add`, Claude Code's `EnterWorktree`) gets its port block
the first time one of them runs, never the main checkout's ports. Slots are recorded in
`.git/forklift-worktrees.json` (shared by all worktrees, never committed) under a lock, so two agents
creating worktrees at once can't get the same slot.

**Docker.** Start the stack with `pnpm compose:gym up -d --build` (docs/ENV.md). It is its own
Compose project, `forklift-<name>_gym` (`forklift_gym` in the main checkout), so each worktree gets
its own containers, named volumes (the Postgres data) and network. Their ports come from the worktree's block and bind to
`127.0.0.1`. The gym stack's `./data` bind mount is already per worktree, since it's a path inside the
checkout. `list` shows the containers and `rm` removes everything whose compose project is
`forklift-<name>` or `forklift-<name>_*`, by label, so it cleans up even if the compose files changed
since the stack started.

**Test databases.** Tests that need Postgres use `packages/test-postgres`:

```js
import { startPostgres } from '@forklift/test-postgres'
const pg = await startPostgres()   // postgres:19-alpine on a random port; pg.url to connect
await pg.stop()                    // optional: Testcontainers' Ryuk removes it when the run ends
```

Each run gets a fresh database on its own port, so test runs never collide, whichever worktree they
start from. It needs nothing but Docker.

## Running only the tests a change touches

The gym frontend's full Vitest run (about 960 files, 10,900 tests) takes 3 to 4 minutes, mostly
per-file start-up: every file gets its own isolated worker. In the inner loop, run only what your
change can affect, and leave the full run for before you push. From `apps/gym/frontend`:

| Command | Runs |
| --- | --- |
| `pnpm test:watch` | Watch mode: re-runs the tests that import a file when you save it. |
| `pnpm test:changed` | Tests affected by uncommitted changes (`vitest run --changed`). |
| `pnpm test:changed origin/main` | Tests affected by everything on your branch since `origin/main`. |
| `pnpm test:related src/lib/foo.js …` | Tests that import those source files, directly or not. |
| `pnpm exec vitest run src/lib/foo.test.js` | One file (add `-t "name"` for one test). |

"Affected" follows the import graph, so a change to a widely used module (`src/lib/api.ts`, the
store, `src/test-setup.js`, the Vite config) still runs most or all of the suite. `pnpm test` runs
everything plus the native-localization check.

**DOM only where needed.** Test files run in Node by default. A file that needs a browser DOM starts
with `// @vitest-environment happy-dom`; leave it off for logic, API and storage tests, since setting up
happy-dom costs time in every file that asks for it. `src/test-setup.js` loads happy-dom only in DOM
files.

## Building the Android app

The gym app ships to Android through Capacitor (`apps/gym/frontend/android`). The dev machine needs a
JDK and the Android SDK; Android Studio isn't needed.

**One-time setup** (Debian 13; about 0.6 GB for the SDK and 2 GB of Gradle cache after the first build):

```sh
sudo apt-get install -y openjdk-21-jdk-headless unzip   # Capacitor 9 compiles for Java 21

# Android command-line tools: take the newest commandlinetools-linux-*_latest.zip from
# https://developer.android.com/studio#command-line-tools-only
sudo mkdir -p /opt/android-sdk && sudo chown "$USER" /opt/android-sdk
unzip commandlinetools-linux-*_latest.zip -d /tmp/clt
mkdir -p /opt/android-sdk/cmdline-tools && mv /tmp/clt/cmdline-tools /opt/android-sdk/cmdline-tools/latest

# in ~/.profile
export ANDROID_HOME=/opt/android-sdk
export PATH="$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/platform-tools:$PATH"

# packages: the platform matching compileSdk in apps/gym/frontend/android/variables.gradle
sdkmanager "platform-tools" "platforms/android-37.0" "build-tools/36.0.0"
```

Recent command-line tools name packages with `/` (`platforms/android-37.0`), not `;`, and accept the
licences by themselves. Gradle downloads any other build-tools version the Android Gradle plugin wants
on the first build.

`~/.profile` is read by login shells only. In a non-login shell (an agent's command runner, a
`ssh host cmd`), run `export ANDROID_HOME=/opt/android-sdk` first, or Gradle can't find the SDK.

**Debug build**, from a worktree made with `--install gym-frontend`. No exercise media are needed:
without `APP_MEDIA_DIR`, `build:mobile` skips staging them and the app shows a plain tile.

```sh
cd apps/gym/frontend
pnpm run build:mobile                  # web bundle (+ media from APP_MEDIA_DIR, if set) + cap sync
cd android && ./gradlew assembleDebug  # ~3.5 min cold, all flavours
```

The APKs land in `app/build/outputs/apk/<flavour>/debug/` (`sideload`, `play`, `fdroid`, `offline`).
Build one flavour with `./gradlew assembleSideloadDebug`. Debug
builds are signed with the SDK's debug key and install next to a release build (`.test` suffix).
Install on a phone over USB or wireless debugging with `adb install -r <apk>`.

Under pnpm, `cap sync` rewrites the generated `android/capacitor.settings.gradle` with paths into `node_modules/.pnpm/<pkg>@<version>/`. The build works with them, but they
change with every dependency bump: don't commit it (`git checkout` it after a build).

**Target.** The app builds with `compileSdk`/`targetSdk` 37 (Android 17) on Android Gradle plugin 9.5
and Gradle 9.9, with Capacitor 9 (minSdk 26, Android 8.0). Targeting 37 brings Android 17's local network protection: the app
declares `ACCESS_LOCAL_NETWORK` and asks for it at start (MainActivity), or a server on the home network
can't be reached.

**Emulator** (optional). With `/dev/kvm` an x86_64 emulator runs headless, to check what a browser
can't show (a link leaving the app, notifications, plugins). Once: add yourself to the `kvm` group,
then

```sh
sdkmanager "emulator" "system-images/android-36/google_apis/x86_64"
echo no | avdmanager create avd -n s24 -k "system-images;android-36;google_apis;x86_64" -d pixel_7
```

Start it with `emulator -avd s24 -no-window -no-audio -gpu swiftshader_indirect -no-snapshot`, then
`adb install -r -g <apk>`, `adb shell input tap <x> <y>` and `adb exec-out screencap -p > shot.png`.
Playwright's `_android` reaches the app's WebView in a debug build. It takes 2 to 3 GB of RAM while it
runs, which counts against the limits below, so stop it when done.

## Limits

- **Memory.** The dev machine has about 10 GB of RAM. A full stack with a browser (gym API,
  Vite, Postgres, Chromium) takes roughly 1.5 to 2 GB, so about 3 or 4 agents can run the whole app at
  the same time. Many more can run unit tests or Testcontainers at once. Stop your stack when you're done.
- **Ports bind to every interface** when the compose files run without `scripts/compose.mjs` (as a
  deployment does). Use the `compose:*` scripts in development, and `127.0.0.1` for anything else you
  start yourself.

## Why no devcontainers (for now)

Decided 2026-12-13. The dev machine is already an isolated, disposable environment with Docker, so a
devcontainer would add little. It would add Docker-in-Docker (or socket mounting) for Testcontainers and
a separate `node_modules` per container. Worktrees also fit badly, because a worktree's `.git` file points
at the main checkout, outside the container's mount. Revisit if someone wants to open the repo in VS Code
or Codespaces from another machine.
