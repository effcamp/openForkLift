---
name: validate-in-browser
description: Check a change in the running app by driving it in a phone-sized browser, with a recorded video and trace to attach to the PR. Use after changing anything a user can see or do in the app (screens, forms, navigation, offline behaviour), before opening or updating a PR, or when asked to "try it", "check it in the app" or "record a demo".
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

## Scripted checks

- `pnpm test`: all specs in `e2e/tests/`, headless, video + trace kept for failures
- `pnpm test:record`: the same, keeping video + trace for every test
- Add a spec to `e2e/tests/` when a flow is worth checking on every change.

## Reporting

In the PR description, say what you checked and what you saw. Name the session folder, and
attach `video.webm` or the screenshots where the PR tool allows it. Never commit anything from
`e2e/.artifacts/`: it is gitignored.

## Good to know

- One session per worktree at a time; `pnpm browse status` shows what is open.
- Keep it to three or four agents running browsers at once on the dev machine; more just slows
  everyone down.
- The app's port is `E2E_PORT`: the worktree's port block in `.env.local` (made on first run if
  missing), `.env` in the main checkout, or the shell. `E2E_DEVICE` picks another device, `--headed` shows the window where there is
  a display.
