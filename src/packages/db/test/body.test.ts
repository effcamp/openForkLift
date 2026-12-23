// One set of body data (body.ts): nutrition reads the gym's weigh-ins and day notes. A real Postgres; needs Docker.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { startPostgres } from '@forklift/test-postgres'
import { openDb, migrate, weightsKg, bodyFatDays, bodyDays, dayNoteText } from '../index.ts'
import type { Db } from '../index.ts'
import { fill } from './fill.ts'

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

async function reset() {
  await db.$client.unsafe(`truncate gym.weigh_ins, gym.measurements, core.day_notes, gym.settings`)
}

test('nutrition reads the weights in kg and the day note as a line', async () => {
  await reset()
  await fill(db, {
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
    await fill(db, { bwDaily, bodyweight: [{ d: '2026-12-01', w: 1, ins: day }] })
    assert.deepEqual(await weightsKg(db, '2026-12-01', '2026-12-01'), [{ date: '2026-12-01', weightKg }])
  }
  await db.$client`update gym.weigh_ins set unit = 'lb', weight = 176.4 where id = 'a'`
  assert.equal((await weightsKg(db, '2026-12-01', '2026-12-01'))[0]?.weightKg, 82)
})

test("nutrition reads the scale's body fat by its day", async () => {
  await reset()
  const at = Date.UTC(2026, 11, 2, 12)
  await fill(db, {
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
