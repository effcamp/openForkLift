// The timings (src/**/*.bench.tsx), which `pnpm test` never runs: `pnpm bench:records`.
import { mergeConfig } from 'vite'
import base from './vite.config.js'

const config = mergeConfig(base, {})
config.test = { ...config.test, include: ['src/**/*.bench.tsx'] }
export default config
