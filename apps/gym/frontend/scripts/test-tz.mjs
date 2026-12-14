#!/usr/bin/env node
// Runs vitest once per time zone (issue #92): UTC as on CI, America/Halifax (DST −4/−3) and
// Australia/Lord_Howe (+10:30/+11, a 30-minute DST shift). A date bug that only shows away from UTC
// fails here. With no arguments it runs the whole suite in each zone; arguments go to vitest
// (`pnpm test:tz src/lib/time.test.ts`). TZ_ZONES=Asia/Tokyo,UTC picks other zones.
import { spawnSync } from 'node:child_process'

const zones = (process.env.TZ_ZONES ?? 'UTC,America/Halifax,Australia/Lord_Howe').split(',')
const failed = []
for (const zone of zones) {
  console.log(`\n── TZ=${zone} ──`)
  const run = spawnSync('pnpm', ['exec', 'vitest', 'run', ...process.argv.slice(2)], {
    stdio: 'inherit',
    env: { ...process.env, TZ: zone }
  })
  if (run.status !== 0) failed.push(zone)
}
if (failed.length) {
  console.error(`\nfailed in: ${failed.join(', ')}`)
  process.exit(1)
}
console.log(`\npassed in: ${zones.join(', ')}`)
