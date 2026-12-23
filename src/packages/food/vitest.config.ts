import { defineConfig } from 'vitest/config'
import { fileURLToPath } from 'node:url'

export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('.', import.meta.url)),
    },
  },
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    maxWorkers: process.env.CI ? undefined : 6, // a shared machine: docs/DEV_ENVIRONMENT.md
    // integration tests each boot an in-memory PGlite; give them room
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
})
