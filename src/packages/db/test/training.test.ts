// The gym's training and body profile as nutrition's check-in reads them (src/training.ts).
// A real Postgres; needs Docker.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { startPostgres } from '@forklift/test-postgres'
import { openDb, migrate, gymTraining, gymBody } from '../index.ts'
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

const bench = (w: number, r: number) => ({ id: '0025', sets: [{ w, r, done: true }] })

test('the workouts of a range, the own exercises, the routines and the plan', async () => {
  await fill(db, {
    unit: 'lb',
    workouts: [
      { id: 'w1', d: '2026-11-01', start: 1, end: 3600001, name: 'Push', entries: [bench(225, 5)] },
      {
        id: 'w2',
        d: '2026-11-08',
        start: 2,
        end: 3600002,
        name: 'Push',
        entries: [bench(230, 5), { id: 'c1', sets: [{ w: 50, r: 10 }] }]
      },
      { id: 'w3', d: '2026-12-01', name: 'Legs', entries: [] }
    ],
    customEx: [{ id: 'c1', name: 'My press' }],
    routines: [{ id: 'r1', name: 'Push', items: [] }],
    week: { 1: ['r1'], 0: 'rest' },
    dayPlan: { '2026-11-20': ['r1'] },
    sex: 'female',
    birthYear: 1990,
    heightCm: 168,
    targetW: 150
  })
  const g = await gymTraining(db, '2026-11-01', '2026-11-30')
  assert.equal(g.unit, 'lb')
  assert.deepEqual(
    g.workouts.map(w => w.id),
    ['w1', 'w2']
  )
  assert.deepEqual((g.workouts[1]!.entries as unknown[]).length, 2)
  assert.deepEqual(g.customEx, [{ id: 'c1', name: 'My press' }])
  assert.deepEqual(g.routines, [{ id: 'r1', name: 'Push' }])
  assert.deepEqual(g.week, { 1: ['r1'], 0: 'rest' })
  assert.deepEqual(g.dayPlan, { '2026-11-20': ['r1'] })

  // the light read: the days and the clock, no sets
  const light = await gymTraining(db, '2026-11-01', '2026-12-31', { entries: false })
  assert.deepEqual(light.workouts, [
    { d: '2026-11-01', start: 1, end: 3600001 },
    { d: '2026-11-08', start: 2, end: 3600002 },
    { d: '2026-12-01', start: null, end: null }
  ])

  assert.deepEqual(await gymBody(db), { sex: 'female', birthYear: 1990, heightCm: 168, goalKg: 68 })
})

test('a profile that says nothing about the body', async () => {
  await db.$client.unsafe('truncate gym.settings')
  assert.deepEqual(await gymBody(db), { sex: null, birthYear: null, heightCm: null, goalKg: null })
  const g = await gymTraining(db, '2026-01-01', '2026-01-31')
  assert.deepEqual([g.unit, g.week, g.dayPlan], ['kg', {}, {}])
})
