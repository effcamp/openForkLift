# e2e: browser checks and recorded sessions

End-to-end checks for the app with [Playwright](https://playwright.dev), and recorded browser
sessions that agents (or people) use to check a change and attach to a PR. The plan is in
[issue 12](https://github.com/effcamp/openForkLift/issues/12).

The app under test is `src/apps/client`, from its Vite dev server.

## Setup

```sh
pnpm install      # from the repo root, if you haven't yet
cd e2e
pnpm run setup    # Chromium for Playwright, plus its system libraries (uses sudo)
```

## Commands

| Command | What it does |
|---|---|
| `pnpm test` | Run the specs in `tests/`, headless on a Pixel 7-sized Chromium, against the whole dev stack (below). Video and trace kept for failures. |
| `pnpm test:record` | The same, keeping video and trace for every test. |
| `pnpm test:ui` | Playwright's UI mode, to watch and debug tests. |
| `pnpm report` | Open the last HTML report (videos and traces are linked from it). |
| `pnpm app` | Run the app in the foreground on this worktree's port. |
| `pnpm browse start [path] [--label name] [--headed]` | Start a recorded session: app (if not running), browser, video, trace. |
| `pnpm pw <command>` | Drive the session with the [Playwright CLI](https://github.com/microsoft/playwright-cli): `snapshot`, `click e12`, `fill e5 "80"`, `video-chapter "Title"`, … |
| `pnpm browse stop` | Save everything to the session folder and close. |
| `pnpm browse status` | Show this worktree's app URL and open session. |

A session folder, `.artifacts/sessions/<timestamp>-<label>/`, holds:

- `video.webm`: the whole session, with chapter cards and each action highlighted
- `trace/`: open with `pnpm exec playwright show-trace .artifacts/sessions/<folder>/trace` (DOM
  snapshots, network, console and every action, step by step)
- `final.png`, `console.log`, `requests.txt`, and `app.log` when the session started the app

Everything under `.artifacts/` is gitignored.

## What the specs run against

`pnpm test` starts `pnpm dev:gym` from the repo root (Postgres in Docker, the API, the app on
`GYM_WEB__PORT`), or reuses it when it already runs on this worktree's ports, and stops it after.
So Docker must be running. The API seeds the food catalogue on its first start
(`NUTRITION_SEED_ON_START=1`), and the specs sign in as the one owner, which `global-setup.ts` makes on a fresh
database before the first of them starts.

- `tests/smoke.spec.ts`: the app loads on a phone with no errors.
- `tests/food-speed.spec.ts`: a typed barcode finds its food and logs it, and how many taps the everyday food logs take from the Food tab (search
  and log ≤ 5, a quick entry ≤ 3, repeat yesterday ≤ 2), ported from nutrition's own speed test.
  Typing is free, every tap counts. A change that adds a tap to one of these fails here.
- `tests/label-scan.spec.ts`: a photographed nutrition label (drawn by the test, read by the real
  text models) fills in a new food, which is then logged.
- `tests/recipe-ingredients.spec.ts`: a food logged at dinner goes into a new recipe from the diary at the
  amount eaten, and a typed barcode's product goes in from the barcode's screen, which comes back to the recipe as it was left.
- `tests/meal-recipe.spec.ts`: a meal's ⋯ makes a recipe of its foods at the amounts eaten (a quick entry left out); saved
  with its switch on, one portion takes the foods' place in the meal, and with it off the meal stays as it was.
- `tests/meal-fold.spec.ts`: the diary's meals start as one line (`openMeal` in `open-meal.ts` opens one), and the arrow stays put.
- `tests/supplements.spec.ts`: a supplement's time is kept, and one taken shows on the diary.
- `tests/account.spec.ts`: sign in, make an API token, sign out, sign in again, and revoke the token.
- `tests/two-devices.spec.ts`: two browsers that logged while one had no connection end up with both workouts, and
  a sign-out keeps a workout that was not sent yet for the next sign-in.
- `tests/edit-workout.spec.ts`: a past workout's sets are corrected where it is, and the same workout corrected on two
  devices, one of them without a connection, ends as the last edit on both, also when that one was edited twice.
- `tests/offline-workout.spec.ts`: a workout logged without a connection survives a restart and
  reaches the server once, with every set, when the connection is back.

A spec with more than one device gets each from `device.ts`: a signed-in browser that can lose its server, and what
the server and that browser hold.

Open the app in a spec with `openApp(page, path, ready)` (`open-app.ts`), not a bare `page.goto`.
Starting or stopping any container on the machine makes Chromium drop the requests in flight
(`net::ERR_NETWORK_CHANGED`), and an app that lost a module on the way stays a blank page. `openApp`
starts over on that error only; every other failure still fails the test.

`pnpm browse` and `pnpm app` still run the frontend alone on `E2E_PORT`, for quick checks.

## Environment

`env.mjs` loads the repo's env files with the same loader as the root dev scripts
(`scripts/env.mjs`: `.env`, then the main checkout's `.env.local`, then this checkout's `.env.local`,
then the shell), in the app's scope (`GYM_WEB`). In a worktree without a port block it
makes one first (`scripts/worktree.mjs`). It reads:

| Variable | Default | |
|---|---|---|
| `GYM_WEB__PORT` | `8080` from `.env`; in a worktree, from its `.env.local` | Port of the dev stack's app, which `pnpm test` runs against |
| `E2E_PORT` | `8090` from `.env`; in a worktree, slot base + 20 from its `.env.local` | Port of the app `pnpm browse` and `pnpm app` run |
| `E2E_BASE_URL` | `http://127.0.0.1:$E2E_PORT` | Browse an app that runs elsewhere |
| `E2E_DEVICE` | `Pixel 7` | Device the browse session emulates |
| `E2E_RECORD` | unset | Keep video and trace for every test |
| `PLAYWRIGHT_CLI_SESSION` | `forklift-$E2E_PORT` | Browser session name for the CLI |

## In CI

Every PR and the *Release* workflow run `pnpm -C e2e test` as one of their checks
(`.github/workflows/checks.yml`), on a fresh clone with the ports from `.env`, and with Docker for the
dev Postgres. A red run blocks the merge or stops the release; the HTML report, videos and traces are
uploaded as the `e2e-artifacts` workflow artifact.

## Running several at once

Each worktree runs its own app on its own port, and the Playwright CLI keeps a separate
workspace per worktree (the `.playwright/` folder at the repo root holds its config), so several
agents can check changes at the same time without touching each other's app, browser, cookies or
recordings. What they do share is the machine's CPU and memory: on
the dev machine, keep it to three or four at once.

The Playwright CLI always runs from the repo root (`pnpm pw` takes care of that), because it
reads `.playwright/cli.config.json` from the working directory.
