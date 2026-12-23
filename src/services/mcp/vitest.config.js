import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['test/**/*.test.js'],
    globals: false,
    environment: 'node',
    pool: 'forks',
    maxWorkers: process.env.CI ? undefined : 6, // a shared machine: docs/DEV_ENVIRONMENT.md
    // The e2e tests start the gym api, which keeps its state in Postgres: one for the run.
    globalSetup: ['../../packages/test-postgres/shared.ts'],
    isolate: true,
    reporters: ['default']
  }
})
