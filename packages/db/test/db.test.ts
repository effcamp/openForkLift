// The schemas on a real Postgres (Testcontainers): migrations, the one-time import, and the profile
// read back. Needs Docker.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { startPostgres } from '@forklift/test-postgres'
import { openDb, migrate, importProfile, loadProfile, hasProfile, schema } from '../src/index.ts'
import type { Db } from '../src/index.ts'
import { joinProfile, splitProfile } from '../src/records.ts'
import { SAMPLE } from './sample.ts'

let pg: Awaited<ReturnType<typeof startPostgres>>
let db: Db

before(async () => {
  pg = await startPostgres()
  db = openDb(pg.url)
})
after(async () => {
  await db?.$client.end()
  await pg?.stop()
})

test('migrations run, and running them again changes nothing', async () => {
  await migrate(db)
  await migrate(db)
  const schemas =
    await db.$client`select schema_name from information_schema.schemata where schema_name in ('core', 'gym') order by 1`
  assert.deepEqual(
    schemas.map(r => r.schema_name),
    ['core', 'gym']
  )
  assert.equal(await hasProfile(db), false)
})

test('the import writes every record once, and the profile reads back as it was', async () => {
  assert.equal(await importProfile(db, SAMPLE), true)
  assert.equal(await hasProfile(db), true)
  const { active: _a, _rev: _r, ...want } = SAMPLE
  assert.deepEqual(await loadProfile(db), joinProfile(splitProfile(want)))
  // JSON null stays null, numbers stay numbers
  const back = await loadProfile(db)
  assert.equal(back.targetW, null)
  assert.equal((back.bodyweight as { w: number }[])[0]!.w, 81.4)
})

test('a second import writes nothing', async () => {
  assert.equal(
    await importProfile(db, { unit: 'lb', workouts: [{ id: 'other', d: '2026-01-01', entries: [] }] }),
    false
  )
  assert.equal((await loadProfile(db)).unit, 'kg')
})

test('lifted columns and the change sequence are filled in', async () => {
  const w = await db.select().from(schema.workouts).orderBy(schema.workouts.ord)
  assert.equal(w[0]!.date, '2026-12-01')
  assert.deepEqual(w[0]!.exerciseIds, ['bench', 'row'])
  assert.equal(w[0]!.version, 1)
  const seqs = (
    await db.$client`select seq from gym.workouts union all select seq from core.day_notes union all select seq from gym.settings`
  ).map(r => Number(r.seq))
  assert.equal(new Set(seqs).size, seqs.length, 'every record has its own place in the sequence')
  const wi = await db.select().from(schema.weighIns)
  assert.ok(wi.some(r => r.weight === 81.4 && r.date === '2026-12-01'))
  // stored as JSON objects, not as JSON strings holding JSON
  const kinds = await db.$client`select jsonb_typeof(data) as t from gym.workouts`
  assert.deepEqual(
    kinds.map(r => r.t),
    ['object', 'object']
  )
  const notes = await db.select().from(schema.dayNotes)
  assert.deepEqual(
    notes.map(n => [n.id, n.date, n.tag]),
    [['2026-12-02', '2026-12-02', 'sick']]
  )
})
