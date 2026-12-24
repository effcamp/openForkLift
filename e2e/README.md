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
| `pnpm phone start` / `stop` / `status` | The same in the Android app, on an emulator ([below](#on-the-phone)). |

A session folder, `.artifacts/sessions/<timestamp>-<label>/`, holds:

- `video.webm`: the whole session, with chapter cards and each action highlighted
- `trace/`: open with `pnpm exec playwright show-trace .artifacts/sessions/<folder>/trace` (DOM
  snapshots, network, console and every action, step by step)
- `final.png`, `console.log`, `requests.txt`, and `app.log` when the session started the app

Everything under `.artifacts/` is gitignored.

## On the phone

`pnpm phone` does in the Android app what `pnpm browse` does in the browser, for what only the phone
shows: notifications, alarms, permissions, plugins, reboots. The emulator needs a one-time setup
([docs/DEV_ENVIRONMENT.md](../docs/DEV_ENVIRONMENT.md#building-the-android-app)).

| Command | What it does |
|---|---|
| `pnpm phone start [screen] [--label name]` | Build this worktree's debug APK, start the emulator and this worktree's API (or use the one that runs), install the app, sign it in, record, open the screen. `--wait` waits for the emulator, `--no-build` takes the APK that is there, `--ask` grants no permissions. |
| `pnpm phone pw <command>` | `pnpm pw` for the app's page. |
| `pnpm phone tap <words>`, `screen`, `shot [name]` | The whole screen: tap what says these words (`--shade`: in the notifications), list the words on it, take a picture. |
| `pnpm phone notifications`, `alarms` | What the app shows and has set. |
| `pnpm phone time <when>`, `zone <zone>` | Set the clock (`21:29:55`, `2026-04-21T21:29`, `+30m`, `real`) and the time zone. |
| `pnpm phone offline`, `online`, `kill`, `open`, `reboot` | Take the network away, end the app's process, open the app (again), restart Android. |
| `pnpm phone adb <arguments>` | Anything else, on this emulator only. For a reboot, `phone reboot`: it saves the recording first. |
| `pnpm phone stop` | Save everything to the session folder, and stop everything the session started. |

The session folder is like a browser's: `video.mp4`, `trace/`, `final.png`, `console.log`, `requests.txt`,
and `logcat.txt`, `server.log` and the other logs. A reboot starts a `video-2.mp4`, and each new start of
the app a `trace-2/`, `trace-3/`, ...

An emulator has no scale, so the debug build has a pretend one (`src/debug`, not in a release). It speaks the
real protocol, so everything above Bluetooth itself runs as on a phone:

```sh
R="adb shell am broadcast -n io.github.effcamp.forklift.test/io.github.effcamp.forklift.scale.FakeScaleReceiver"
pnpm phone $=R --es do on                              # and off: from the app's next start (phone kill, phone open)
pnpm phone $=R --es do step --ef kg 81.4 --ei ohm 520  # somebody steps on it; --ei ohm 0 measures only the weight
pnpm phone $=R --es do away                            # it is gone in the middle; bluetooth-off and bluetooth-on
```

The same switch gives it a pretend measuring tape, there from the first *Use a Bluetooth tape* on:

```sh
pnpm phone $=R --es do pull --ef cm 84.2               # pulled out to this; awake again too
pnpm phone $=R --es do press                           # its button; zero: the button held
pnpm phone $=R --es do straight                        # and around; inches and cm; sleep
pnpm phone $=R --es do say --es text hello             # any message; strange --ez yes true: not a tape after all
```

(`$=R` splits the words in zsh; in bash it is `$R`.)

Its camera sees a drawn room, so barcodes are held up to the scanner that stays open (Food, Foods, Pantry,
*Put away*) the same way; everything after the reading itself is the real thing:

```sh
B="adb shell am broadcast -n io.github.effcamp.forklift.test/io.github.effcamp.forklift.FakeScanReceiver"
pnpm phone $=B --es code 4006381333931                 # --es format EAN_8, UPC_A or UPC_E for the others
```

It wears no watch either. This one writes made-up heart rate for the last so many minutes to the phone's own Health
Connect, going up and down between two rates, for what the app reads there and sends to the server:

```sh
H="adb shell am broadcast -n io.github.effcamp.forklift.test/io.github.effcamp.forklift.FakeWatchReceiver"
pnpm phone $=H --ei minutes 40 --ei low 95 --ei high 155
```

How it works, and what it leaves alone:

- **The phone** is a throwaway copy of the AVD `forklift` (made the first time; `E2E_AVD` takes another), so
  nothing done on it lasts. It has ports and an adb server of its own: a plain `adb` doesn't see it,
  and it never touches a real phone or an emulator started by hand.
- **The API** is reached at `10.0.2.2`, over the emulator's network, so offline is really offline. Its clock is the
  machine's, whatever `phone time` says.
- **The lock** is one per user, for every checkout. A process of the session holds it (`phone-keeper.mjs`), and
  the system frees it when that process ends, so a killed session blocks nobody: the next command clears
  away what it left. The process also ends the session when its worktree is gone, or after two hours in which nobody
  used it (`E2E_PHONE_IDLE_MINUTES`).
- **Stopping** goes by a mark that everything a session starts carries, processes and the database's container
  (`scripts/phone-lock.mjs`), never by name, port or a saved process id. A server or database that ran already is used and left running.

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
  Once saved, that product is in Recent, in the ingredient picker and in Add food.
- `tests/meal-recipe.spec.ts`: a meal's ⋯ makes a recipe of its foods at the amounts eaten (a quick entry left out); saved
  with its switch on, one portion takes the foods' place in the meal, and with it off the meal stays as it was.
- `tests/meal-plan.spec.ts`: a planned meal waits in its meal and can be skipped on one day; a meal's ⋯ copies, saves and
  plans it; the diary's meals start as one line (`openMeal` in `open-meal.ts` opens one), and the arrow stays put.
- `tests/pantry.spec.ts`: typed barcodes go into the pantry, one nobody knows is kept and filled in from there; a snack is logged
  from it and marked as used up, an ingredient picked from it, and what was put away without a connection arrives once.
- `tests/supplements.spec.ts`: a supplement's time is kept, and one taken shows on the diary.
- `tests/account.spec.ts`: sign in, make an API token, sign out, sign in again, and revoke the token.
- `tests/two-devices.spec.ts`: two browsers that logged while one had no connection end up with both workouts, and
  a sign-out keeps a workout that was not sent yet for the next sign-in.
- `tests/one-tab.spec.ts`: a second tab of one browser takes over with *Use it here*; the first saves and sends nothing more, also when
  an answer reaches it late or it was asleep, and what it had not sent goes out from the new one.
- `tests/edit-workout.spec.ts`: a past workout's sets are corrected where it is, and the same workout corrected on two
  devices, one of them without a connection, ends as the last edit on both.
- `tests/unit-switch.spec.ts`: kg and lb switched on one device while the other has no connection: every weight is
  converted once on both, and the last edit of a workout wins.
- `tests/offline-food.spec.ts`: food logged without a connection arrives once, also when the server fails the first time or its
  answer is lost; one deleted before that was known is gone from the server too, and a change that waited does not undo a newer one.
- `tests/easy-session.spec.ts`: an easy session leaves the top set optional, one tap brings it back, *Make the rest easy* can be
  undone, and the next targets stay as they were.
- `tests/measure-round.spec.ts`: a guided round of measurements without a connection is left, gone on with where it was, and
  reaches the server with its single tries.
- `tests/offline-workout.spec.ts`: a workout logged without a connection survives a restart and
  reaches the server once, with every set, when the connection is back.

A spec with more than one device gets each from `device.ts`: a signed-in browser that can lose its server, and what
the server and that browser hold.

All specs share the one account and its database, and two of them run at a time, so another spec writes to both while
yours runs:

- Train exercises no other spec trains (`grep` for the id) when you check what the app suggests next: it goes by the
  whole history.
- Log food on a day of your own, and look for records by a name of your own, not by how many there are.
- Don't check a record's version on the server: another device moves workouts and routines in their list. `sendsOf`
  (`device.ts`) says what a page itself sent of a workout.
- Don't expect kilograms on the screen: `unit-switch.spec.ts` turns the account to pounds for a while. `weightOf`
  (`device.ts`) says what a page has.
- Tests that change a setting of the account and tests that go by it belong in one file, which runs in order.
- `openAppWithHistory` before taking the connection away, when the history is opened without one: the dev server sends
  a screen's code when it is needed or the app is idle.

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
| `E2E_AVD` | `forklift` | Android virtual device `pnpm phone` runs a copy of |
| `E2E_PHONE_IDLE_MINUTES` | `120` | How long a phone session nobody uses stays open |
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
recordings. The emulator is the exception: one session at a time. What they do share is the machine's CPU and memory: on
the dev machine, keep it to three or four at once.

The Playwright CLI always runs from the repo root (`pnpm pw` takes care of that), because it
reads `.playwright/cli.config.json` from the working directory.
