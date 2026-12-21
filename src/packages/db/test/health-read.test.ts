// Reading the health records back (health-read.ts): days in the record's own zone, records over midnight,
// two phones, pages and buckets, and one person's records apart from another's. A real Postgres; needs Docker.
import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { startPostgres } from '@forklift/test-postgres'
import {
  healthApps,
  healthAppsIn,
  healthDayReadings,
  healthDaySamples,
  healthDaySteps,
  healthDaySums,
  healthPage,
  healthSamples,
  healthSessions,
  healthTypeDays,
  healthUploads,
  migrate,
  openDb,
  readHealth,
  uploadHealth
} from '../index.ts'
import type { Db, HealthRecord } from '../index.ts'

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
beforeEach(async () => {
  await db.$client`truncate health.records, health.cursors`
})

const WATCH = 'com.example.watch'
const PHONE = 'com.example.phone'
const HOUR = 3_600_000
const DAY = 24 * HOUR
const at = (d: number, h: number, m = 0) => Date.UTC(2026, 5, d, h, m)
const day = (d: number) => Date.UTC(2026, 5, d) / DAY
const days = (a: number, b: number) => ({ first: day(a), last: day(b) })
const who = { user: 'u1', zone: 'UTC' }

let n = 0
const rec = (
  type: string,
  start: number,
  end: number | null,
  data: Record<string, unknown>,
  more: Partial<HealthRecord> = {}
): HealthRecord => ({
  id: `r${++n}`,
  type,
  origin: WATCH,
  start,
  end,
  zoneOffset: 0,
  modified: start,
  data,
  ...more
})
const send = async (records: HealthRecord[], user = 'u1', source = 'phone-one') => {
  const r = await uploadHealth(db, user, { source, stream: `s${++n}`, from: null, to: 'c', records, deleted: [] })
  assert.equal(r.applied, true)
}
const kcal = [{ metric: 'kcal', type: 'TotalCaloriesBurned', path: ['kcal'] }]
const sums = (d: { first: number; last: number }, phones = 1, w = who, metrics = kcal) =>
  readHealth(db, async sql => [...(await healthDaySums(sql, w, d, phones, metrics))].sort((a, b) => a.day - b.day))

void test('a sum is shared out at the midnight of the record’s own zone', async () => {
  await send([
    // 22:00 to 02:00 in Halifax summer time: half in each day.
    rec('TotalCaloriesBurned', at(3, 1), at(3, 5), { kcal: 400 }, { zoneOffset: -10800 }),
    // Up to midnight exactly: all in the day before.
    rec('TotalCaloriesBurned', at(3, 2), at(3, 3), { kcal: 10 }, { zoneOffset: -10800 }),
    rec('TotalCaloriesBurned', at(3, 6), at(3, 7), { kcal: 'secret' })
  ])
  assert.deepEqual(
    (await sums(days(1, 5))).map(r => [r.day, r.value, r.minutes]),
    [
      [day(2), 210, 180],
      [day(3), 200, 120]
    ]
  )
  // The same with the range starting in the middle of it.
  assert.deepEqual(
    (await sums(days(3, 5))).map(r => r.value),
    [200]
  )
})

void test('a record without a zone of its own is in the profile’s', async () => {
  await send([rec('Weight', at(3, 2), null, { kg: 80 }, { zoneOffset: null })])
  const weight = [{ metric: 'kg', type: 'Weight', path: ['kg'] }]
  const on = (zone: string) =>
    readHealth(db, async sql =>
      (await healthDayReadings(sql, { user: 'u1', zone }, days(1, 5), weight)).map(r => r.day)
    )
  assert.deepEqual(await on('UTC'), [day(3)])
  assert.deepEqual(await on('America/Halifax'), [day(2)])
})

void test('the day’s average and first reading, and only numbers count', async () => {
  await send([
    rec('Weight', at(3, 20), null, { kg: 82 }),
    rec('Weight', at(3, 7), null, { kg: 80 }),
    rec('Weight', at(3, 6), null, { kg: null }),
    rec('Nutrition', at(3, 8), at(3, 9), { kcal: 100, grams: { protein: 7 } })
  ])
  const r = await readHealth(db, sql =>
    healthDayReadings(sql, who, days(3, 3), [
      { metric: 'kg', type: 'Weight', path: ['kg'] },
      { metric: 'protein', type: 'Nutrition', path: ['grams', 'protein'] }
    ])
  )
  assert.deepEqual(Object.fromEntries(r.map(x => [x.metric, [x.value, x.first]])), { kg: [81, 80], protein: [7, 7] })
})

void test('the same span from an old and a new phone counts once; two records of one phone both count', async () => {
  const twice = () => rec('TotalCaloriesBurned', at(3, 8), at(3, 9), { kcal: 100 })
  await send([twice()])
  await send([twice(), twice()], 'u1', 'phone-two')
  const { phones } = await readHealth(db, sql => healthUploads(sql, 'u1'))
  assert.equal(phones, 2)
  assert.deepEqual(
    (await sums(days(3, 3), phones)).map(r => r.value),
    [200]
  )
})

void test('steps are the newest total of the day', async () => {
  const total = (count: number, modified: number, d = '2026-06-03') =>
    rec('StepsDaily', at(3, 0), at(4, 0), { day: d, count }, { origin: 'healthconnect.aggregate', modified })
  await send([total(5000, 1), total(5200, 2), total(9, 1, '2026-06-09')])
  const r = await readHealth(db, sql => healthDaySteps(sql, 'u1', '2026-06-01', '2026-06-05'))
  assert.deepEqual(
    [...r].map(x => ({ ...x })),
    [{ day: '2026-06-03', steps: 5200 }]
  )
})

const beat = (start: number, values: number[], more: Partial<HealthRecord> = {}) =>
  rec(
    'HeartRate',
    start,
    start + values.length * 60_000,
    { samples: values.map((v, i) => [start + i * 60_000, v]) },
    more
  )

void test('samples by day go by their own time, not the record’s start', async () => {
  await send([
    beat(at(3, 23, 58), [50, 60, 70, 80]),
    rec('HeartRate', at(3, 5), at(3, 6), { samples: 'none' }),
    rec('HeartRate', at(3, 5), at(3, 6), { samples: [[at(3, 5), null], 'x', []] })
  ])
  const r = await readHealth(db, sql => healthDaySamples(sql, who, days(3, 4), 'HeartRate'))
  assert.deepEqual(
    [...r].sort((a, b) => a.day - b.day).map(x => [x.day, x.average, x.min, x.max, x.count]),
    [
      [day(3), 55, 50, 60, 2],
      [day(4), 75, 70, 80, 2]
    ]
  )
})

void test('buckets and single samples come in pages that go on where the last one stopped', async () => {
  // Ten minutes on the 3rd, then nothing until the 20th; another watch in between is not mixed in.
  await send([
    beat(at(3, 8), [60, 61, 62, 63, 64, 65, 66, 67, 68, 69]),
    beat(at(20, 8), [90, 91]),
    beat(at(10, 8), [200], { origin: 'com.other.watch' })
  ])
  const ask = (from: number, bucket: number, limit: number) =>
    readHealth(db, sql =>
      healthSamples(sql, { user: 'u1', type: 'HeartRate', origin: WATCH, from, to: at(30, 0), bucket, limit })
    )
  const first = await ask(at(1, 0), 300_000, 2)
  assert.deepEqual(
    first.rows.map(r => [r.at, r.average, r.min, r.max, r.count]),
    [
      [at(3, 8), 62, 60, 64, 5],
      [at(3, 8, 5), 67, 65, 69, 5]
    ]
  )
  assert.equal(first.next, at(20, 8), 'the empty weeks are skipped')
  const second = await ask(first.next, 300_000, 2)
  assert.deepEqual([second.rows.length, second.next], [1, null])

  const seen: number[] = []
  let from: number | null = at(3, 8, 3)
  for (let i = 0; from !== null && i < 20; i++) {
    const page = await ask(from, 0, 4)
    seen.push(...page.rows.map(r => r.average))
    from = page.next
  }
  assert.deepEqual(seen, [63, 64, 65, 66, 67, 68, 69, 90, 91])
  assert.deepEqual(
    await readHealth(db, sql => healthAppsIn(sql, 'u1', 'HeartRate', { from: at(3, 0), to: at(4, 0) })),
    [WATCH]
  )
})

void test('pages of records neither lose nor repeat one, with equal starts and a size limit', async () => {
  await send(Array.from({ length: 7 }, (_, i) => rec('Weight', at(3, 8), null, { kg: i, notes: 'x'.repeat(100) })))
  const ids: string[] = []
  let after: { start: number; id: string } | undefined
  let pages = 0
  for (;;) {
    const p = await readHealth(db, sql =>
      healthPage(sql, { user: 'u1', type: 'Weight', from: at(3, 0), to: at(4, 0), after, limit: 3, size: 260 })
    )
    pages++
    ids.push(...p.rows.map(r => r.id))
    after = p.rows.at(-1)
    if (!p.more) break
  }
  assert.equal(ids.length, 7)
  assert.equal(new Set(ids).size, 7)
  assert.equal(pages, 4, 'two to a page: a third would be over the size')
  // One record over the size still comes, on its own.
  const big = await readHealth(db, sql =>
    healthPage(sql, { user: 'u1', type: 'Weight', from: at(3, 0), to: at(4, 0), limit: 3, size: 1 })
  )
  assert.deepEqual([big.rows.length, big.more], [1, true])
})

void test('ForkLift’s own copies come after the other apps, and those by days', async () => {
  await send([
    rec('Weight', at(1, 8), null, { kg: 1 }, { origin: 'io.github.effcamp.forklift' }),
    rec('Weight', at(2, 8), null, { kg: 1 }, { origin: 'io.github.effcamp.forklift' }),
    rec('Weight', at(3, 8), null, { kg: 1 }, { origin: 'io.github.effcamp.forklift' }),
    rec('Weight', at(1, 8), null, { kg: 1 }, { origin: PHONE }),
    rec('Weight', at(1, 9), null, { kg: 1 }, { origin: PHONE }),
    rec('Weight', at(1, 8), null, { kg: 1 }),
    rec('Weight', at(2, 8), null, { kg: 1 })
  ])
  const apps = await readHealth(db, sql => healthApps(sql, who, ['Weight']))
  assert.deepEqual(apps.get('Weight'), [WATCH, PHONE, 'io.github.effcamp.forklift'])
})

void test('deleted records are only counted, and nobody reads another’s', async () => {
  const gone = beat(at(3, 8), [60])
  const night = rec('SleepSession', at(3, 23), at(4, 7), { stages: [] })
  await send([gone, night, rec('TotalCaloriesBurned', at(3, 8), at(3, 9), { kcal: 5 })])
  await uploadHealth(db, 'u1', {
    source: 'phone-one',
    stream: 'del',
    from: null,
    to: 'c',
    records: [],
    deleted: [gone.id]
  })
  await send([beat(at(3, 9), [61, 62])], 'u2')

  const all = days(1, 9)
  const span = { from: at(1, 0), to: at(9, 0) }
  const read = (user: string) =>
    readHealth(db, async sql => {
      const w = { user, zone: 'UTC' }
      return {
        overview: (await healthTypeDays(sql, w, ['HeartRate', 'SleepSession'])).map(r => [
          r.type,
          r.day,
          r.records,
          r.deleted
        ]),
        heart: (await healthDaySamples(sql, w, all, 'HeartRate')).length,
        kcal: (await healthDaySums(sql, w, all, 1, kcal)).length,
        nights: (await healthSessions(sql, w, all, 1, 'SleepSession')).length,
        page: (await healthPage(sql, { user, type: 'HeartRate', ...span, limit: 9, size: 9999 })).rows.length,
        apps: await healthAppsIn(sql, user, 'HeartRate', span),
        samples: (await healthSamples(sql, { user, type: 'HeartRate', origin: WATCH, ...span, bucket: 0, limit: 9 }))
          .rows.length
      }
    })
  assert.deepEqual(await read('u1'), {
    overview: [
      ['HeartRate', day(3), 0, 1],
      // The night is of the day it ends on.
      ['SleepSession', day(4), 1, 0]
    ],
    heart: 0,
    kcal: 1,
    nights: 1,
    page: 0,
    apps: [],
    samples: 0
  })
  assert.deepEqual(await read('u2'), {
    overview: [['HeartRate', day(3), 1, 0]],
    heart: 1,
    kcal: 0,
    nights: 0,
    page: 1,
    apps: [WATCH],
    samples: 2
  })
})

void test('a read cannot write', async () => {
  await assert.rejects(
    readHealth(db, sql => sql`delete from health.records`),
    /read-only/
  )
})
