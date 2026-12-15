// Only the timings in this folder; `pnpm test` never runs them.
import { fileURLToPath } from 'node:url'
import { mergeConfig } from 'vite'
import base from '../vite.config.js'

export default mergeConfig(base, {
  root: fileURLToPath(new URL('..', import.meta.url)),
  test: { include: ['bench/**/*.bench.jsx'] }
})
