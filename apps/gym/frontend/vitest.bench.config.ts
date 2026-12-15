// The timings (src/**/*.bench.tsx), which `pnpm test` never runs: `pnpm bench:records`.
import type { UserConfig } from 'vite'
import base from './vite.config.js'

const { test, ...config } = base as UserConfig & { test: object }
export default { ...config, test: { ...test, include: ['src/**/*.bench.tsx'] } }
