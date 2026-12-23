// One set of body data (src/body.ts): nutrition reads the gym's weigh-ins and day notes, and what
// nutrition kept on its own moves into the records once. A real Postgres; needs Docker.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { startPostgres } from '@forklift/test-postgres'
import {
  openDb,
  migrate,
  importProfile,
  foldNutritionBody,
  weightsKg,
  bodyFatDays,
  bodyDays,
  dayNoteText,
  loadProfile,
  changesSince
} from '../index.ts'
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

// The few columns of nutrition's tables the fold reads (src/packages/food/db/schema.ts).
async function nutritionTables() {
  await db.$client.unsafe(`
    create schema if not exists nutrition;
    drop table if exists nutrition.body_weights, nutrition.body_measurements, nutrition.day_notes, nutrition.users;
    create table nutrition.users (id uuid primary key, role text not null, created_at timestamptz not null default now());
    create table nutrition.body_weights (id uuid primary key default gen_random_uuid(), user_id uuid not null, date date not null,
      weight_kg real not null, source text not null default 'manual', created_at timestamptz not null default now());
    create table nutrition.body_measurements (id uuid primary key default gen_random_uuid(), user_id uuid not null, date date not null,
      kind text not null, value real not null, created_at timestamptz not null default now());
    create table nutrition.day_notes (user_id uuid not null, date date not null, text text not null, updated_at timestamptz not null default now());
    insert into nutrition.users values ('00000000-0000-4000-8000-000000000001', 'admin', now());
  `)
}
const U = '00000000-0000-4000-8000-000000000001'

async function reset() {
  await db.$client.unsafe(`truncate gym.weigh_ins, gym.measurements, core.day_notes, gym.settings, core.sync_ops`)
}

test('nothing to fold while nutrition has no tables', async () => {
  assert.equal(await foldNutritionBody(db), 0)
})

test("nutrition's own weigh-ins, measurements and notes become records; a day the gym has keeps its own", async () => {
  await reset()
  await nutritionTables()
  await importProfile(db, {
    unit: 'lb',
    bodyweight: [
      { d: '2026-11-01', w: 180, t: 1 },
      { d: '2026-11-10', w: 178, t: 2 }
    ],
    measurements: [{ d: '2026-11-01', t: 1, waist: 90 }],
    dayNotes: { '2026-11-03': { tag: 'sick', _ts: 1 } }
  })
  await db.$client.unsafe(`
    insert into nutrition.body_weights (user_id, date, weight_kg, source) values
      ('${U}', '2026-11-01', 81, 'manual'),   -- the gym has this day
      ('${U}', '2026-11-05', 80, 'manual'),
      ('${U}', '2026-11-06', 79.5, 'opengym'); -- a copy of a gym weigh-in
    insert into nutrition.body_measurements (user_id, date, kind, value) values
      ('${U}', '2026-11-01', 'waist', 91), ('${U}', '2026-11-05', 'waist', 88), ('${U}', '2026-11-05', 'arm', 35.25);
    insert into nutrition.day_notes (user_id, date, text) values ('${U}', '2026-11-03', 'flu'), ('${U}', '2026-11-04', 'dinner out');
  `)
  const before = (await changesSince(db, 0)).cursor
  assert.equal(await foldNutritionBody(db), 3)

  const S = (await loadProfile(db)) as {
    bodyweight: { d: string; w: number }[]
    measurements: Record<string, unknown>[]
    dayNotes: Record<string, { text?: string; tag?: string }>
  }
  // in pounds, as the profile keeps them, and in date order
  assert.deepEqual(
    S.bodyweight.map(b => [b.d, b.w]),
    [
      ['2026-11-01', 180],
      ['2026-11-05', 176.4],
      ['2026-11-10', 178]
    ]
  )
  assert.deepEqual(
    S.measurements.map(m => [m.d, m.waist, m.upperArmRight]),
    [
      ['2026-11-01', 90, undefined],
      ['2026-11-05', 88, 35.3]
    ]
  )
  assert.deepEqual(S.dayNotes['2026-11-03'], { tag: 'sick', _ts: 1 }, "the gym's note stays")
  assert.equal(S.dayNotes['2026-11-04']!.text, 'dinner out')
  // devices hear of them
  assert.equal((await changesSince(db, before)).records.length, 3)
  // nutrition's rows are gone, so a second run does nothing
  const [left] = await db.$client<
    { n: number }[]
  >`select (select count(*) from nutrition.body_weights)::int + (select count(*) from nutrition.body_measurements)::int + (select count(*) from nutrition.day_notes)::int as n`
  assert.equal(left!.n, 0)
  assert.equal(await foldNutritionBody(db), 0)
})

test('nutrition reads the weights in kg and the day note as a line', async () => {
  await reset()
  await importProfile(db, {
    unit: 'lb',
    bodyweight: [
      { d: '2026-12-01', w: 200, t: 1 },
      { d: '2026-12-02', w: 198, t: 2 },
      { d: '2026-12-09', w: 190, t: 3 }
    ],
    dayNotes: { '2026-12-01': { tag: 'travel', _ts: 1 }, '2026-12-02': { tag: 'sick', text: ' Flu ', _ts: 1 } }
  })
  assert.deepEqual(await weightsKg(db, '2026-12-01', '2026-12-02'), [
    { date: '2026-12-01', weightKg: 90.72 },
    { date: '2026-12-02', weightKg: 89.81 }
  ])
  // Written in kg, and not converted yet since a switch to lb.
  await db.$client`update gym.weigh_ins set unit = 'kg', weight = 90 where date = '2026-12-02'`
  assert.equal((await weightsKg(db, '2026-12-02', '2026-12-02'))[0]?.weightKg, 90)
  assert.equal(await dayNoteText(db, '2026-12-01'), 'Travelling')
  assert.equal(await dayNoteText(db, '2026-12-02'), 'Flu')
  assert.equal(await dayNoteText(db, '2026-12-03'), null)
})

test('of a day with several weigh-ins nutrition reads the one the profile shows, also in two units', async () => {
  const day = [
    { id: 'b', d: '2026-12-01', at: '21:00', w: 82, t: 1 },
    { id: 'a', d: '2026-12-01', at: '07:00', w: 80, t: 2 },
    { id: 'c', d: '2026-12-01', at: '23:00', w: 84, t: 0 }
  ]
  for (const [bwDaily, weightKg] of [
    [undefined, 80],
    ['first', 80],
    ['last', 84],
    ['avg', 82]
  ] as const) {
    await reset()
    await importProfile(db, { bwDaily, bodyweight: [{ d: '2026-12-01', w: 1, ins: day }] })
    assert.deepEqual(await weightsKg(db, '2026-12-01', '2026-12-01'), [{ date: '2026-12-01', weightKg }])
  }
  await db.$client`update gym.weigh_ins set unit = 'lb', weight = 176.4 where id = 'a'`
  assert.equal((await weightsKg(db, '2026-12-01', '2026-12-01'))[0]?.weightKg, 82)
})

test("nutrition reads the scale's body fat by its day", async () => {
  await reset()
  const at = Date.UTC(2026, 11, 2, 12)
  await importProfile(db, {
    bodyComp: {
      late: { k: 'fat', t: at + 1000, v: 21, d: '2026-12-02', _ts: 1 },
      first: { k: 'fat', t: at, v: 20.5, d: '2026-12-02', _ts: 1 },
      lean: { k: 'lean', t: at - 1, v: 60, d: '2026-12-02', _ts: 1 },
      undated: { k: 'fat', t: at, v: 30, _ts: 1 },
      before: { k: 'fat', t: at, v: 22, d: '2026-12-01', _ts: 1 },
      after: { k: 'fat', t: at, v: 22, d: '2026-12-04', _ts: 1 }
    },
    bodyweight: [
      { d: '2026-12-02', ins: [{ id: 'x', d: '2026-12-02', at: '08:00', w: 80, t: at + 500, body: { fat: 20.9 } }] },
      { d: '2026-12-03', ins: [{ id: 'y', d: '2026-12-03', at: '08:00', w: 80, t: at, body: { fat: 21.4 } }] }
    ],
    measurements: [{ d: '2026-12-03', t: 1, bodyFat: 15 }]
  })
  assert.deepEqual(await bodyFatDays(db, '2026-12-01', '2026-12-03'), [
    { date: '2026-12-01', pct: 22 },
    { date: '2026-12-02', pct: 20.5 },
    { date: '2026-12-03', pct: 21.4 }
  ])
  // Every kind goes by the day's first as well, and a body that is no list of values is passed over.
  await db.$client`update gym.weigh_ins set data = jsonb_set(data, '{body,lean}', '61.5') where data -> 'body' ? 'fat'`
  await db.$client`update gym.weigh_ins set data = data || '{"body":"x"}' where not data ? 'body'`
  const all = await bodyDays(db, '2026-12-01', '2026-12-03', ['fat', 'lean'])
  assert.deepEqual(
    all.filter(r => r.kind === 'fat').map(r => r.value),
    [22, 20.5, 21.4]
  )
  assert.ok(all.some(r => r.kind === 'lean' && r.value === 61.5))
})
