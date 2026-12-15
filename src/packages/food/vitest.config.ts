import { defineConfig } from 'vitest/config'
import { fileURLToPath } from 'node:url'

export default defineConfig({
  resolve: {
    alias: {
      '@contract': fileURLToPath(new URL('../../services/api/trpc/food', import.meta.url)),
      '@': fileURLToPath(new URL('.', import.meta.url)),
    },
  },
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    // integration tests each boot an in-memory PGlite; give them room
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
})
