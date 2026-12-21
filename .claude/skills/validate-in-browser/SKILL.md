---
name: validate-in-browser
description: Check a change in the running app by driving it in a phone-sized browser, or in the Android app on an emulator for what a browser can't show (notifications, alarms, permissions, plugins, reboots), with a recorded video and trace to attach to the PR. Use after changing anything a user can see or do in the app (screens, forms, navigation, offline behaviour), before opening or updating a PR, or when asked to "try it", "check it in the app" or "record a demo".
---

# Validate a change in the browser

Everything lives in `e2e/` (see `e2e/README.md`). Run the commands from `e2e/` in **your own
worktree**: each worktree gets its own app port and its own browser session, so other agents
working in parallel are never affected.

## First time in a worktree

```sh
pnpm install         # from the worktree root: every package, linked from pnpm's shared store
cd e2e
pnpm run setup       # downloads Chromium (once per machine) and its system libraries
                     # (`pnpm run setup`, not `pnpm setup`, which is pnpm's own command)
```

## Exploratory check, recorded

1. Start a session. This starts the app on this worktree's port if it isn't running, opens a
   Pixel 7-sized Chromium, and starts the video and the trace:
   ```sh
   pnpm browse start /some/path --label short-name-of-the-change
   ```
2. Drive it with `pnpm -s pw <command>` (the Playwright CLI, already bound to your session):
   - `snapshot` or `find "Add set"` to see the page and get element refs (`e12`)
   - `click e12`, `fill e5 "80"`, `press Enter`, `goto /#/home`, `go-back`
   - `video-chapter "Log a set"` before each step you want marked in the video
   - `screenshot --filename=e2e/.artifacts/sessions/<folder>/step.png` for a still (paths are
     relative to the repo root, where the CLI runs)
   - `console error` and `requests` to check for errors and failed calls
   - `network-state-set offline` / `online` to check offline behaviour
   - `pnpm exec playwright-cli --help` lists everything; the full reference is in
     `node_modules/@playwright/cli/skills/playwright-cli/`
3. Stop. This saves the video, the trace, the console, the requests and a final screenshot to
   `e2e/.artifacts/sessions/<timestamp>-<label>/`, closes the browser, and stops the app if the
   session started it:
   ```sh
   pnpm browse stop
   ```
   It prints the console errors. With no API running, `502` errors on `/api/...` are expected;
   anything else is worth a look.

Look at `final.png` (and any step screenshots) yourself before you call the change done.

## In the Android app

The browser is the first choice: it is faster, and every worktree can have one. Use the emulator for what
only the phone does: notifications and their buttons, alarms, permission questions, widgets, native
plugins, the app being killed or offline in the background, a reboot, another time zone.

```sh
pnpm phone start /food --label short-name    # about a minute, after a first build of a few; give the command 10
pnpm phone pw snapshot                       # the app's page, driven as `pnpm pw` drives the browser
pnpm phone stop                              # saves the recording and stops everything it started
```

`start` builds this worktree's debug APK, starts an emulator and this worktree's API, installs the app
with its permissions granted (`--ask`: without, to see it ask), signs it in, and records the whole screen,
dialogs and notifications included. A reminder that rings while the app is closed:

```sh
pnpm phone open /food/supplements            # with a supplement due at 21:30; the app hands over its reminders
pnpm phone alarms                            # set for 21:30?
pnpm phone kill                              # the app's process is gone, its alarms stay
pnpm phone time 21:29:55                     # the clock jumps, instead of waiting; a few seconds later:
pnpm phone notifications                     # what it says, and its buttons
pnpm phone tap --shade "Take"                # any words on the screen; --shade opens the notifications first
pnpm phone shot after-the-tap
```

`offline`, `online`, `zone Europe/Lisbon`, `reboot`, `screen` (the words on it) and `adb <anything>` are
there too; `pnpm phone` lists them all.

- **One session at a time on the machine** (it takes about 5 GB of memory). A second `start` says which
  worktree has the emulator and since when; `start --wait` waits for it. Never stop someone else's emulator,
  and stop yours as soon as you are done: others wait. Unused for two hours, it closes by itself.
- Every session starts from the same clean phone: what you did in the last one (the clock, the app's data)
  is gone. What the app sent to this worktree's API stays.
- The app asks the server again when it is opened, not while it is in front: after adding something
  through the API, `kill` and `open` it.
- `open` and `pw` hold on to the app's page, which then believes it is on screen even with another app in front: it
  plays the end of a rest itself, and no notification comes. For what happens in the background, `kill`, start the
  app with `adb shell am start -n io.github.effcamp.forklift.test/io.github.effcamp.forklift.MainActivity`, and leave `pw` alone.
- After changing the app, `stop` and `start` again. `--no-build` skips the build when only the API changed.
- `readFile failed ... does not exist` errors in the console are the app's first start, not a problem.

## Scripted checks

- `pnpm test`: all specs in `e2e/tests/`, headless, video + trace kept for failures
- `pnpm test:record`: the same, keeping video + trace for every test
- Add a spec to `e2e/tests/` when a flow is worth checking on every change.

## Reporting

In the PR description, say what you checked and what you saw. Name the session folder, and
attach `video.webm` or the screenshots where the PR tool allows it. Never commit anything from
`e2e/.artifacts/`: it is gitignored.

## Good to know

- One browser session per worktree at a time; `pnpm browse status` shows what is open.
- Keep it to three or four agents running browsers at once on the dev machine; more just slows
  everyone down.
- The app's port is `E2E_PORT`: the worktree's port block in `.env.local` (made on first run if
  missing), `.env` in the main checkout, or the shell. `E2E_DEVICE` picks another device, `--headed` shows the window where there is
  a display.
