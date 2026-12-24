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
  healthFirstDays,
  healthHeartHours,
  healthHeartMinutes,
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
      (await healthDayReadings(sql, { user: 'u1', zone }, days(1, 5), 1, weight)).map(r => r.day)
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
    healthDayReadings(sql, who, days(3, 3), 1, [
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
  const r = await readHealth(db, sql => healthDaySamples(sql, who, days(3, 4), 1, 'HeartRate'))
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
      healthSamples(sql, {
        user: 'u1',
        type: 'HeartRate',
        origin: WATCH,
        phones: 1,
        from,
        to: at(30, 0),
        bucket,
        limit
      })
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
        heart: (await healthDaySamples(sql, w, all, 1, 'HeartRate')).length,
        kcal: (await healthDaySums(sql, w, all, 1, kcal)).length,
        nights: (await healthSessions(sql, w, all, 1, 'SleepSession')).length,
        page: (await healthPage(sql, { user, type: 'HeartRate', ...span, limit: 9, size: 9999 })).rows.length,
        apps: await healthAppsIn(sql, user, 'HeartRate', span),
        samples: (
          await healthSamples(sql, { user, type: 'HeartRate', origin: WATCH, phones: 1, ...span, bucket: 0, limit: 9 })
        ).rows.length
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

void test('a last reading at the very end of its record is in the pages too', async () => {
  // Ten records, each ending on its fifth reading.
  await send(
    Array.from({ length: 10 }, (_, k) => {
      const start = at(3, 8, k * 5)
      return rec('HeartRate', start, start + 240_000, {
        samples: Array.from({ length: 5 }, (_x, i) => [start + i * 60_000, 60 + i])
      })
    })
  )
  const all = async (bucket: number, limit: number) => {
    const seen: number[] = []
    let from: number | null = at(1, 0)
    while (from !== null) {
      const start: number = from
      const page = await readHealth(db, sql =>
        healthSamples(sql, {
          user: 'u1',
          type: 'HeartRate',
          origin: WATCH,
          phones: 1,
          from: start,
          to: at(30, 0),
          bucket,
          limit
        })
      )
      seen.push(...page.rows.map(r => r.at))
      from = page.next
    }
    return seen
  }
  const every = Array.from({ length: 50 }, (_, i) => at(3, 8, i))
  for (const limit of [1, 4, 5, 7, 9, 24, 50]) assert.deepEqual(await all(0, limit), every, `limit ${limit}`)
  for (const limit of [1, 3, 100])
    assert.deepEqual(
      await all(240_000, limit),
      Array.from({ length: 13 }, (_, i) => at(3, 8, i * 4)),
      `buckets, ${limit}`
    )
})

void test('buckets start on the hour of the clocks asked for', async () => {
  await send([
    rec('HeartRate', at(3, 8), at(3, 9), {
      samples: [
        [at(3, 8, 10), 60],
        [at(3, 8, 40), 80]
      ]
    })
  ])
  const r = await readHealth(db, sql =>
    healthSamples(sql, {
      user: 'u1',
      type: 'HeartRate',
      origin: WATCH,
      phones: 1,
      from: at(3, 0),
      to: at(4, 0),
      bucket: HOUR,
      limit: 10,
      offset: 5.5 * HOUR
    })
  )
  assert.deepEqual(
    r.rows.map(x => [x.at, x.average]),
    [
      [at(3, 7, 30), 60],
      [at(3, 8, 30), 80]
    ]
  )
})

void test('heart rate by hour is in the record’s own zone, and only the hours asked for', async () => {
  const beats = (start: number, end: number, samples: [number, number][], more = {}) =>
    rec('HeartRate', start, end, { samples }, { zoneOffset: -10800, ...more })
  // 01:00 to 05:00 there is 04:00 to 08:00 UTC.
  await send([
    beats(at(4, 3), at(4, 3, 59), [[at(4, 3, 30), 90]]),
    beats(at(4, 4), at(4, 4, 59), [
      [at(4, 4), 50],
      [at(4, 4, 30), 52]
    ]),
    beats(at(4, 7, 30), at(4, 8, 30), [
      [at(4, 7, 59), 54],
      [at(4, 8), 100]
    ]),
    beats(at(4, 20), at(5, 5), [
      [at(4, 20), 120],
      [at(5, 4, 30), 48]
    ])
  ])
  const r = await readHealth(db, sql => healthHeartHours(sql, who, days(4, 5), 1, [1, 4]))
  assert.deepEqual(
    r.map(x => [x.day, x.hour, x.total, x.min, x.max, x.count]),
    [
      [day(4), 1, 102, 50, 52, 2],
      [day(4), 4, 54, 54, 54, 1],
      [day(5), 1, 48, 48, 48, 1]
    ]
  )
  const whole = await readHealth(db, sql => healthHeartHours(sql, who, days(4, 4), 1, [0, 23]))
  assert.deepEqual(
    whole.map(x => x.hour),
    [0, 1, 4, 5, 17]
  )
})

void test('the first day of a type, and nothing for one that is not there', async () => {
  await send([
    rec('HeartRate', at(4, 1), at(4, 2), {}, { zoneOffset: -10800 }),
    rec('HeartRate', at(9, 1), at(9, 2), {})
  ])
  const r = await readHealth(db, sql => healthFirstDays(sql, who, ['HeartRate', 'Distance']))
  assert.deepEqual(
    r.map(x => x.day),
    [day(3)]
  )
})

void test('the same heart rate from an old and a new phone counts once', async () => {
  const beats = () =>
    rec('HeartRate', at(3, 1), at(3, 1, 10), {
      samples: [
        [at(3, 1), 60],
        [at(3, 1, 5), 70]
      ]
    })
  await send([beats()])
  await send([beats()], 'u1', 'phone-two')
  await readHealth(db, async sql => {
    assert.equal((await healthDaySamples(sql, who, days(3, 3), 2, 'HeartRate'))[0]?.count, 2)
    assert.equal((await healthHeartHours(sql, who, days(3, 3), 2, [0, 23]))[0]?.count, 2)
    const all = { user: 'u1', type: 'HeartRate', origin: WATCH, phones: 2, from: at(1, 0), to: at(9, 0) }
    assert.equal((await healthSamples(sql, { ...all, bucket: 0, limit: 10 })).rows.length, 2)
    assert.equal((await healthSamples(sql, { ...all, bucket: HOUR, limit: 10 })).rows[0]?.count, 2)
  })
})

void test('numbers that make no sense are left out, and break nothing', async () => {
  await send([
    rec('TotalCaloriesBurned', at(3, 1), at(3, 2), { kcal: 1e308 }),
    rec('TotalCaloriesBurned', at(3, 2), at(3, 3), { kcal: 1e308 }),
    rec('TotalCaloriesBurned', at(3, 3), at(3, 4), { kcal: 70 }),
    rec('HeartRate', at(3, 1), at(3, 2), {
      samples: [
        [at(3, 1), 1e308],
        [at(3, 1), 1e308],
        [1e300, 60],
        [at(3, 1), 61]
      ]
    }),
    rec('HeartRate', at(3, 22), at(4, 2), {
      samples: [
        [1e300, 60],
        [at(3, 23), 63]
      ]
    }),
    rec('SleepSession', at(3, 0), at(3, 7), { endZoneOffset: 1e12 })
  ])
  assert.deepEqual(
    (await sums(days(3, 3))).map(x => x.value),
    [70]
  )
  await readHealth(db, async sql => {
    const [r] = await healthDaySamples(sql, who, days(3, 3), 1, 'HeartRate')
    assert.deepEqual([r?.count, r?.average], [2, 62])
    assert.equal((await healthHeartHours(sql, who, days(3, 4), 1, [0, 23])).length, 2)
    assert.equal((await healthSessions(sql, who, days(3, 3), 1, 'SleepSession'))[0]?.endZone, 0)
  })
})

void test('a profile zone that is an offset is read the right way round', async () => {
  await send([rec('TotalCaloriesBurned', at(4, 22), at(4, 23), { kcal: 5 }, { zoneOffset: null })])
  assert.deepEqual(
    (await sums(days(1, 9), 1, { user: 'u1', zone: '+03:00' })).map(x => x.day),
    [day(5)]
  )
  assert.deepEqual(
    (await sums(days(1, 9), 1, { user: 'u1', zone: '-03:30' })).map(x => x.day),
    [day(4)]
  )
})

void test('several slow statements together are stopped, and the database works on', async () => {
  const slow = readHealth(
    db,
    async sql => {
      for (let i = 0; i < 20; i++) await sql`select pg_sleep(0.1)`
    },
    500
  )
  await assert.rejects(slow, (e: unknown) => ['25P04', '57014'].includes((e as { code: string }).code))
  assert.deepEqual(await sums(days(1, 2)), [])
})

void test('heart rate by the minute: the average of each, one across two records, and none that is missing', async () => {
  const beats = (start: number, list: [number, number][], more: Partial<HealthRecord> = {}) =>
    rec(
      'HeartRate',
      start,
      start + (list.at(-1) as [number, number])[0] * 1000,
      { samples: list.map(([s, v]) => [start + s * 1000, v]) },
      more
    )
  await send([
    // 12:00 in two records, 12:01 out of the second; then a gap up to 12:10.
    beats(at(3, 12), [
      [0, 100],
      [20, 110]
    ]),
    beats(at(3, 12) + 40_000, [
      [0, 120],
      [30, 140]
    ]),
    beats(at(3, 12, 10), [[0, 90]]),
    // Over midnight: a minute in each day.
    beats(at(3, 23, 59), [
      [0, 80],
      [60, 82]
    ]),
    // The same evening three hours east, where the day has changed already.
    beats(at(4, 22), [[0, 70]], { zoneOffset: 10800 }),
    // Its end, and a reading in it, are in the year 9999.
    rec(
      'HeartRate',
      at(3, 12),
      253_370_764_800_000,
      {
        samples: [
          [at(3, 12), 200],
          [253_370_764_800_000, 90]
        ]
      },
      { origin: PHONE }
    )
  ])
  const read = (least: number, d = days(3, 5)) =>
    readHealth(db, async sql => [...(await healthHeartMinutes(sql, who, d, 1, least))])
  const m = (d: number, h: number, min = 0) => at(d, h, min) / 60_000
  const all = await read(0)
  assert.deepEqual(
    all.map(r => [r.origin, r.day, r.measured, r.min, r.max]),
    [
      [PHONE, day(3), 1, 200, 200],
      [WATCH, day(3), 4, 80, 140],
      [WATCH, day(4), 1, 82, 82],
      [WATCH, day(5), 1, 70, 70]
    ]
  )
  assert.deepEqual(all[1]?.minutes, [m(3, 12), m(3, 12, 1), m(3, 12, 10), m(3, 23, 59)])
  assert.deepEqual(all[1]?.bpm, [110, 140, 90, 80])
  assert.deepEqual([all[1]?.zones, all[3]?.zones], [[0, 0, 0, 0], [10800]])
  // Only the higher ones are listed; how much was measured stays.
  const [high] = (await read(110, days(3, 3))).filter(r => r.origin === WATCH)
  assert.deepEqual([high?.measured, high?.minutes, high?.bpm], [4, [m(3, 12), m(3, 12, 1)], [110, 140]])
})

void test('a minute that an old and a new phone both sent counts once, and another person’s never', async () => {
  const one = (v: number) => rec('HeartRate', at(3, 12), at(3, 12) + 9000, { samples: [[at(3, 12), v]] })
  await send([one(100)])
  await send([one(120)], 'u1', 'phone-two')
  await send([one(180)], 'u2', 'phone-three')
  const rows = await readHealth(db, sql => healthHeartMinutes(sql, who, days(3, 3), 2, 0))
  assert.deepEqual(
    rows.map(r => [r.measured, r.bpm]),
    [[1, [120]]]
  )
})
