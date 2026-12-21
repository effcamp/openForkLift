// The health records (health.ts): batches over a cursor, repeats, changes, deletions, and one
// person's records apart from another's. A real Postgres; needs Docker.
import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { startPostgres } from '@forklift/test-postgres'
import { healthCursors, migrate, openDb, uploadHealth } from '../index.ts'
import type { Db, HealthBatch, HealthRecord } from '../index.ts'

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

const T = Date.UTC(2026, 4, 3, 8)
const rec = (id: string, more: Partial<HealthRecord> = {}): HealthRecord => ({
  id,
  type: 'HeartRate',
  origin: 'com.example.watch',
  start: T,
  end: T + 60_000,
  zoneOffset: 7200,
  modified: T + 90_000,
  data: { samples: [[T, 61]] },
  ...more
})
const batch = (from: string | null, to: string, more: Partial<HealthBatch> = {}): HealthBatch => ({
  source: 'phone-one',
  stream: 'HeartRate',
  from,
  to,
  records: [],
  deleted: [],
  ...more
})
type Row = { hc_id: string; data: unknown; gone: boolean; source: string; received_at: Date }
const rows = (user = 'u1') => db.$client<Row[]>`
  select hc_id, data, deleted_at is not null as gone, source, received_at from health.records
  where user_id = ${user} order by hc_id`

void test('a batch is kept with its cursor, and the same one again changes nothing', async () => {
  const b = batch(null, 'c1', { records: [rec('a'), rec('b')] })
  assert.deepEqual(await uploadHealth(db, 'u1', b), { applied: true, cursor: 'c1' })
  const first = await rows()
  // The answer was lost: the phone sends it again, and hears where the server is.
  assert.deepEqual(await uploadHealth(db, 'u1', b), { applied: false, cursor: 'c1' })
  // Read again from the start (a new token): the same records, not one row touched.
  assert.equal((await uploadHealth(db, 'u1', { ...b, from: 'c1', to: 'c2' })).applied, true)
  assert.deepEqual(await rows(), first)
  assert.deepEqual(await healthCursors(db, 'u1', 'phone-one'), { HeartRate: 'c2' })

  const [row] = await db.$client`
    select type, origin, extract(epoch from start_at)::float8 * 1000 as s, extract(epoch from end_at)::float8 * 1000 as e,
      zone_offset, jsonb_typeof(data) as kind, data->'samples'->0->>1 as bpm from health.records where hc_id = 'a'`
  assert.deepEqual(
    { ...row },
    {
      type: 'HeartRate',
      origin: 'com.example.watch',
      s: T,
      e: T + 60_000,
      zone_offset: 7200,
      kind: 'object',
      bpm: '61'
    }
  )
})

void test('a batch that goes on from another cursor writes nothing, late or early', async () => {
  await uploadHealth(db, 'u1', batch(null, 'c1', { records: [rec('a')] }))
  await uploadHealth(db, 'u1', batch('c1', 'c2', { deleted: ['a'] }))
  // The first one arrives a second time, after the deletion.
  assert.deepEqual(await uploadHealth(db, 'u1', batch(null, 'c1', { records: [rec('a')] })), {
    applied: false,
    cursor: 'c2'
  })
  assert.deepEqual(
    (await rows()).map(r => [r.hc_id, r.gone]),
    [['a', true]]
  )
  assert.deepEqual(await uploadHealth(db, 'u1', batch('c9', 'c10', { records: [rec('z')] })), {
    applied: false,
    cursor: 'c2'
  })
  assert.equal((await rows()).length, 1)
})

void test('two batches from the same cursor at once: one is written', async () => {
  const both = await Promise.all(
    ['x', 'y'].map(id => uploadHealth(db, 'u1', batch(null, 'to-' + id, { records: [rec(id)] })))
  )
  assert.equal(both.filter(r => r.applied).length, 1)
  assert.equal((await rows()).length, 1)
})

void test('a changed record is replaced, an older copy is not, and one that is back is no longer deleted', async () => {
  await uploadHealth(db, 'u1', batch(null, 'c1', { records: [rec('a')] }))
  await uploadHealth(db, 'u1', batch('c1', 'c2', { records: [rec('a', { modified: T + 99_000, data: { n: 2 } })] }))
  await uploadHealth(db, 'u1', batch('c2', 'c3', { records: [rec('a', { data: { n: 1 } })] }))
  assert.deepEqual((await rows())[0]?.data, { n: 2 })
  await uploadHealth(db, 'u1', batch('c3', 'c4', { deleted: ['a', 'never-sent'] }))
  assert.deepEqual(
    (await rows()).map(r => [r.hc_id, r.gone, r.data]),
    [['a', true, { n: 2 }]]
  )
  await uploadHealth(db, 'u1', batch('c4', 'c5', { records: [rec('a', { modified: T + 99_000, data: { n: 2 } })] }))
  assert.equal((await rows())[0]?.gone, false)
})

void test('each phone has cursors of its own, and deletes only what it sent last', async () => {
  await uploadHealth(db, 'u1', batch(null, 'c1', { records: [rec('a'), rec('b')] }))
  await uploadHealth(db, 'u1', batch(null, 'd1', { source: 'phone-two', records: [rec('b')] }))
  assert.deepEqual(await healthCursors(db, 'u1', 'phone-two'), { HeartRate: 'd1' })
  await uploadHealth(db, 'u1', batch('c1', 'c2', { deleted: ['a', 'b'] }))
  assert.deepEqual(
    (await rows()).map(r => [r.hc_id, r.gone, r.source]),
    [
      ['a', true, 'phone-one'],
      ['b', false, 'phone-two']
    ]
  )
})

void test('one person’s records and cursors are out of another’s reach', async () => {
  await uploadHealth(db, 'u1', batch(null, 'c1', { records: [rec('a', { data: { mine: true } })] }))
  assert.deepEqual(await healthCursors(db, 'u2', 'phone-one'), {})
  // The same source, stream, cursor and ids, under another account.
  assert.deepEqual(await uploadHealth(db, 'u2', batch('c1', 'c2', { deleted: ['a'] })), {
    applied: false,
    cursor: null
  })
  await uploadHealth(db, 'u2', batch(null, 'c1', { records: [rec('a', { data: {}, modified: T + 999_000 })] }))
  await uploadHealth(db, 'u2', batch('c1', 'c2', { deleted: ['a'] }))
  assert.deepEqual(
    (await rows('u1')).map(r => [r.data, r.gone]),
    [[{ mine: true }, false]]
  )
})

void test('what Postgres can’t hold in a text does not keep the batch out', async () => {
  await uploadHealth(
    db,
    'u1',
    batch(null, 'c1', {
      records: [
        rec('a', { data: { title: 'Run\u0000 \ud83d', notes: ['\\u0000'] } }),
        rec('a', { data: { title: 'last' } }),
        rec('b', { data: { title: 'Run\u0000\ud83d', notes: ['\\u0000'] }, end: null, zoneOffset: null })
      ]
    })
  )
  assert.deepEqual(
    (await rows()).map(r => r.data),
    [{ title: 'last' }, { title: 'Run\ufffd', notes: ['\\u0000'] }]
  )
})
