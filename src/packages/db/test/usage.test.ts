// The usage counts (usage.ts): added up by day and read back. A real Postgres; needs Docker.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { startPostgres } from '@forklift/test-postgres'
import { addUsage, migrate, openDb, usageSummary } from '../index.ts'
import type { Db } from '../index.ts'

let pg: Awaited<ReturnType<typeof startPostgres>>
let db: Db
before(async () => {
  pg = await startPostgres()
  db = openDb(pg.url)
  await migrate(db)
})
after(async () => {
  await db?.$client.end()
  await pg?.stop()
})

void test('counts add up by screen and button, and old ones go', async () => {
  const DAY = 86_400_000 // UTC days, which are all this long
  const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString().slice(0, 10)
  const now = ago(0)
  assert.deepEqual(await usageSummary(db, 30, now), { counting_since: null, screens: [], buttons: [] })
  const food = (day: string, name: string, count: number) => ({ day, screen: '/food', name, count })
  await addUsage(db, 'app', [food(ago(1), '', 2), food(ago(1), 'Track', 1), food(ago(40), 'Track', 9)], now)
  await addUsage(db, 'app', [food(ago(1), '', 3), food(now, '', 1), food(ago(500), '', 7)], now)
  await addUsage(db, 'web', [food(now, '', 4), { day: now, screen: '/stats', name: '', count: 1 }], now)
  assert.deepEqual(await usageSummary(db, 30, now), {
    counting_since: ago(40),
    screens: [
      { screen: '/food', app: 6, web: 4, days_used: 2, last_day: now },
      { screen: '/stats', app: 0, web: 1, days_used: 1, last_day: now }
    ],
    buttons: [{ screen: '/food', name: 'Track', app: 1, web: 0, days_used: 1, last_day: ago(1) }]
  })
})
