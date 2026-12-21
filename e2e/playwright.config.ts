import { defineConfig, devices } from '@playwright/test'
import { artifactsDir, repoRoot, stackCommand, stackURL } from './env.mjs'

// E2E_RECORD=1 (pnpm test:record) keeps a video and a trace of every test, not only of failures.
const record = Boolean(process.env.E2E_RECORD)

export default defineConfig({
  testDir: 'tests',
  globalSetup: './global-setup.ts',
  outputDir: `${artifactsDir}/test-results`,
  timeout: 30_000,
  expect: { timeout: 10_000 },
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  // A few workers per run: several agents may be running suites on the same machine at once.
  workers: 2,
  reporter: [['list'], ['html', { outputFolder: `${artifactsDir}/report`, open: 'never' }]],
  use: {
    // the tests run against the whole dev stack (Postgres, the API, the app), as a phone does
    baseURL: stackURL,
    video: record ? 'on' : 'retain-on-failure',
    trace: record ? 'on' : 'retain-on-failure',
    screenshot: 'only-on-failure'
  },
  // The app is mobile-first, so tests run on a phone-sized Chromium.
  projects: [
    { name: 'phone', testIgnore: /food-speed/, use: { ...devices['Pixel 7'] } },
    // the food tap counts share one signed-in page, so they run on their own, in order
    { name: 'food', testMatch: /food-speed/, use: { ...devices['Pixel 7'] } }
  ],
  // `pnpm dev:gym` from the root: one app per project, since Vite refuses a second dev server of
  // the same app. Reused when it already runs on this worktree's port.
  webServer: {
    command: stackCommand,
    cwd: repoRoot,
    // ready once the API answers through the app's proxy, not only the app itself
    url: `${stackURL}/api/health`,
    reuseExistingServer: !process.env.CI,
    timeout: 240_000,
    // stopped, not killed, so Postgres's container goes with it
    gracefulShutdown: { signal: 'SIGTERM', timeout: 10_000 },
    // the API fills the food catalogue on its first start, as a deployment does
    env: { NUTRITION_SEED_ON_START: '1' }
  }
})
