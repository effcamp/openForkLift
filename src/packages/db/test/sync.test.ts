// The records on a real Postgres (Testcontainers), apart from the sync call itself (exchange.test.ts): the cursor, and
// keeping them in step with a whole document. Needs Docker.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { startPostgres } from '@forklift/test-postgres'
import {
  KINDS,
  changesSince,
  currentCursor,
  exchange,
  loadProfile,
  migrate,
  openDb,
  splitProfile,
  writeDiff
} from '../index.ts'
import type { Db, RecordEdit } from '../index.ts'
import { fill, writeWhole } from './fill.ts'
import { SAMPLE } from './sample.ts'

let pg: Awaited<ReturnType<typeof startPostgres>>
let db: Db

before(async () => {
  pg = await startPostgres()
  db = openDb(pg.url)
  await migrate(db)
  await fill(db, SAMPLE)
})
after(async () => {
  await db?.$client.end()
  await pg?.stop()
})

const send = (edits: RecordEdit[]) => exchange(db, { unit: 'kg', since: 0, limit: 5000, edits })
const w3 = { id: 'w3', d: '2026-12-05', entries: [{ id: 'squat', sets: [] }] }

test('a new record takes a later place in the sequence, and its columns are what is in it', async () => {
  const start = await currentCursor(db)
  await send([{ kind: 'workout', id: 'w3', at: 1000, ord: 2, movedAt: 1000, data: w3 }])
  const made = (await changesSince(db, start)).records
  assert.deepEqual(
    made.map(r => r.id),
    ['w3']
  )
  await send([{ kind: 'workout', id: 'w3', at: 2000, data: { ...w3, name: 'Legs' } }])
  assert.ok((await currentCursor(db)) > made[0]!.seq)
  const [row] =
    await db.$client`select date, exercise_ids, ord, data ->> 'name' as name from gym.workouts where id = 'w3'`
  assert.deepEqual([row!.date, row!.exercise_ids, row!.ord, row!.name], ['2026-12-05', ['squat'], 2, 'Legs'])
})

// What a device had before it ever synced, and a default nobody chose, are sent as edited at 0.
test('a record nobody edited is written where there is nothing, loses to a choice, and is replaced by any edit', async () => {
  const say = async (id: string, at: number, data: unknown) => {
    const { written, records } = await send([{ kind: 'setting', id, at, data }])
    return [written, records.find(r => r.kind === 'setting' && r.id === id)?.data]
  }
  assert.deepEqual(await say('newSwitch', 0, true), [1, undefined])
  assert.deepEqual(await say('newSwitch', 5000, false), [1, undefined])
  assert.deepEqual(await say('newSwitch', 0, true), [0, false])
  const r1 = { kind: 'routine' as const, id: 'r1', data: { id: 'r1', name: 'Push A' } }
  assert.equal((await send([{ ...r1, at: 0 }])).written, 0)
  assert.equal((await send([{ ...r1, at: 1 }])).written, 1)
})

test('changes since a cursor: oldest first, tombstones included, in pages', async () => {
  const all = await changesSince(db, 0, 10000)
  assert.equal(all.more, false)
  assert.equal(all.cursor, await currentCursor(db))
  const seqs = all.records.map(r => r.seq)
  assert.deepEqual(
    seqs,
    [...seqs].sort((a, b) => a - b)
  )
  const page = await changesSince(db, 0, 3)
  assert.equal(page.records.length, 3)
  assert.equal(page.more, true)
  const rest = await changesSince(db, page.cursor, 10000)
  assert.equal(page.records.length + rest.records.length, all.records.length)
  const mid = all.records.find(r => r.kind === 'workout' && r.id === 'w3')!
  const after = await changesSince(db, mid.seq - 1)
  assert.equal(after.records[0]!.id, 'w3')
  assert.deepEqual(await changesSince(db, all.cursor), { records: [], cursor: all.cursor, more: false })
})

test('a whole document writes only what differs, and deletes what it no longer has', async () => {
  const before = await loadProfile(db)
  assert.equal(await writeWhole(db, before), 0, 'the same document writes nothing')
  const cursor = await currentCursor(db)
  const next = { ...before, theme: 'sepia', routines: (before.routines as unknown[]).slice(0, -1) }
  assert.equal(await writeWhole(db, next, 7000), 2)
  const changed = await changesSince(db, cursor)
  assert.deepEqual(changed.records.map(r => [r.kind, r.id, r.deleted]).sort(), [
    ['routine', 'r1', true],
    ['setting', 'theme', false]
  ])
  assert.equal((await loadProfile(db)).theme, 'sepia')
})

test('writeDiff writes only what the writer changed, and places a new item between its neighbours', async () => {
  const before = await loadProfile(db)
  // A device writes a record the document writer never saw.
  const dev = await send([{ kind: 'weigh_in', id: 'w9', at: 8000, data: { id: 'w9', d: '2026-12-09', w: 80 } }])
  assert.equal(dev.written, 1)
  const cursor = await currentCursor(db)
  const routines = before.routines as { id: string }[]
  const after = { ...before, theme: 'light', routines: [{ id: 'r9', name: 'Legs' }, ...routines] }
  assert.equal((await writeDiff(db, before, after, 9000)).written, 2)
  const changed = (await changesSince(db, cursor)).records
  assert.deepEqual(changed.map(r => [r.kind, r.id]).sort(), [
    ['routine', 'r9'],
    ['setting', 'theme']
  ])
  const S = await loadProfile(db)
  assert.deepEqual(
    (S.routines as { id: string }[]).map(r => r.id),
    ['r9', ...routines.map(r => r.id)]
  )
  assert.ok(
    (S.bodyweight as { d: string }[]).some(w => w.d === '2026-12-09'),
    "the device's record stays"
  )
  assert.equal((await writeDiff(db, S, S)).written, 0)
  // A deletion by the writer
  assert.equal((await writeDiff(db, S, { ...S, routines: (S.routines as unknown[]).slice(1) })).written, 1)
  assert.ok(!((await loadProfile(db)) as { routines: { id: string }[] }).routines.some(r => r.id === 'r9'))
})

test('a record of every kind can be deleted, and its tombstone reaches the other devices', async () => {
  const recs = splitProfile(SAMPLE)
  assert.deepEqual([...new Set(recs.map(r => r.kind))].sort(), KINDS.filter(k => k !== 'equipment_profile').sort())
  await writeWhole(db, { ...SAMPLE, equipProfiles: [{ id: 'e1', name: 'Home' }] })
  const from = await currentCursor(db)
  const all = (await changesSince(db, 0, 5000)).records.filter(r => !r.deleted && !/^unit(Set)?$/.test(r.id))
  assert.ok(all.some(r => r.kind === 'equipment_profile'))
  const out = await send(all.map(r => ({ kind: r.kind, id: r.id, at: Date.now() + 1000, deleted: true })))
  assert.deepEqual([out.written, out.refused], [all.length, []])
  const gone = (await changesSince(db, from, 5000)).records
  assert.equal(gone.filter(r => r.deleted).length, all.length)
  const [row] = await db.$client`select map, key from gym.map_entries where id = 'exWeights:bench'`
  assert.deepEqual({ ...row }, { map: 'exWeights', key: 'bench' })
})

test('each record says which unit it was written in, a deleted one the unit it was in; a whole document is in its own', async () => {
  const unitsOf = async () => [...new Set((await changesSince(db, 0, 5000)).records.map(r => r.unit))]
  await writeWhole(db, { ...SAMPLE, workouts: [w3], unit: 'kg' })
  const S = await loadProfile(db)
  await writeDiff(db, S, { ...S, unit: 'lb' })
  assert.deepEqual(await unitsOf(), ['lb'])
  await writeWhole(db, { ...S, unit: 'kg' })
  assert.deepEqual(await unitsOf(), ['kg'])
})
