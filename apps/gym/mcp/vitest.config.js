import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['test/**/*.test.js'],
    globals: false,
    environment: 'node',
    pool: 'forks',
    // The e2e tests start the gym api, which keeps its state in Postgres: one for the run.
    globalSetup: ['../../../packages/test-postgres/shared.js'],
    isolate: true,
    reporters: ['default']
  }
})
