import { defineConfig, devices } from '@playwright/test'
import { appCommand, appDir, artifactsDir, baseURL, port } from './env.mjs'

// E2E_RECORD=1 (npm run test:record) keeps a video and a trace of every test, not only of failures.
const record = Boolean(process.env.E2E_RECORD)

export default defineConfig({
  testDir: 'tests',
  outputDir: `${artifactsDir}/test-results`,
  timeout: 30_000,
  expect: { timeout: 10_000 },
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  // A few workers per run: several agents may be running suites on the same machine at once.
  workers: 2,
  reporter: [['list'], ['html', { outputFolder: `${artifactsDir}/report`, open: 'never' }]],
  use: {
    baseURL,
    video: record ? 'on' : 'retain-on-failure',
    trace: record ? 'on' : 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  // The app is mobile-first, so tests run on a phone-sized Chromium.
  projects: [{ name: 'phone', use: { ...devices['Pixel 7'] } }],
  webServer: {
    command: appCommand,
    cwd: appDir,
    url: baseURL,
    // Reuse an app that is already running on this worktree's port (for example one started
    // by `npm run app`); start one otherwise. The port is per worktree, so it is never another
    // agent's app.
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    env: { E2E_PORT: String(port) },
  },
})
