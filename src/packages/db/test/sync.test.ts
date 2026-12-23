// Per-record sync on a real Postgres (Testcontainers): changes, conflicts, retries, the cursor,
// and keeping the records in step with a whole document. Needs Docker.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { startPostgres } from '@forklift/test-postgres'
import {
  openDb,
  migrate,
  importProfile,
  loadProfile,
  applyChanges,
  changesSince,
  currentCursor,
  writeProfile,
  writeDiff,
  splitProfile,
  KINDS,
  OTHER_UNIT
} from '../index.ts'
import type { Db } from '../index.ts'
import { SAMPLE } from './sample.ts'

let pg: Awaited<ReturnType<typeof startPostgres>>
let db: Db

before(async () => {
  pg = await startPostgres()
  db = openDb(pg.url)
  await migrate(db)
  await importProfile(db, SAMPLE)
})
after(async () => {
  await db?.$client.end()
  await pg?.stop()
})

const w3 = { id: 'w3', d: '2026-12-05', entries: [{ id: 'squat', sets: [] }] }

test('a new record, then an edit on its version: each takes the next version and a later seq', async () => {
  const start = await currentCursor(db)
  const [a] = await applyChanges(db, [
    { opId: 'op1', kind: 'workout', id: 'w3', baseVersion: 0, at: 1000, ord: 2, data: w3 }
  ])
  assert.equal(a!.status, 'ok')
  assert.ok(a!.status === 'ok' && a!.version === 1 && a!.seq > start)
  const [b] = await applyChanges(db, [
    { opId: 'op2', kind: 'workout', id: 'w3', baseVersion: 1, at: 2000, data: { ...w3, name: 'Legs' } }
  ])
  assert.ok(b!.status === 'ok' && b!.version === 2)
  const S = await loadProfile(db)
  assert.equal((S.workouts as { id: string; name?: string }[]).find(w => w.id === 'w3')?.name, 'Legs')
  const [row] = await db.$client`select date, exercise_ids, ord from gym.workouts where id = 'w3'`
  assert.deepEqual([row!.date, row!.exercise_ids, row!.ord], ['2026-12-05', ['squat'], 2])
})

test('a retried change gets its first answer and changes nothing', async () => {
  const [again] = await applyChanges(db, [
    { opId: 'op2', kind: 'workout', id: 'w3', baseVersion: 1, at: 2000, data: { ...w3, name: 'Something else' } }
  ])
  assert.ok(again!.status === 'ok' && again!.version === 2)
  const [row] = await db.$client`select version, data->>'name' as name from gym.workouts where id = 'w3'`
  assert.deepEqual([row!.version, row!.name], [2, 'Legs'])
})

test('a conflict: the later edit wins, the earlier one hears what the record is', async () => {
  // made on version 1, but the record is at 2 (edited at 2000)
  const [older] = await applyChanges(db, [
    { opId: 'op3', kind: 'workout', id: 'w3', baseVersion: 1, at: 1500, data: { ...w3, name: 'Old' } }
  ])
  assert.equal(older!.status, 'kept')
  assert.ok(
    older!.status === 'kept' && (older!.record.data as { name: string }).name === 'Legs' && older!.record.version === 2
  )
  const [newer] = await applyChanges(db, [
    { opId: 'op4', kind: 'workout', id: 'w3', baseVersion: 1, at: 3000, data: { ...w3, name: 'New' } }
  ])
  assert.ok(newer!.status === 'ok' && newer!.version === 3)
})

// An app from before the one call sends a new setting's default with `at` 0: it fills an empty place and never replaces a
// choice. The app now sends so what it had before it ever synced.
void test('a default, sent as made at 0, is written where there is nothing and loses to a choice', async () => {
  const send = (opId: string, id: string, baseVersion: number, at: number, data: unknown) =>
    applyChanges(db, [{ opId, kind: 'setting', id, baseVersion, at, data }]).then(r => r[0])
  assert.equal((await send('def-1', 'newSwitch', 0, 0, true))?.status, 'ok')
  assert.equal((await send('def-2', 'newSwitch', 1, 5000, false))?.status, 'ok')
  const late = await send('def-3', 'newSwitch', 0, 0, true)
  assert.ok(late?.status === 'kept' && late.record.data === false && late.record.version === 2)
})

// A phone whose clock runs a day ahead must not win every conflict from then on (#92): an edit
// cannot have been made after it reached the server, so its time is taken as the server's now.
test("an edit stamped in the server's future counts as made now, and a later real edit still wins", async () => {
  const w9 = { id: 'w9', d: '2026-12-06', entries: [] }
  const [ahead] = await applyChanges(db, [
    {
      opId: 'ahead-1',
      kind: 'workout',
      id: 'w9',
      baseVersion: 0,
      at: Date.now() + 86_400_000,
      ord: 3,
      data: { ...w9, name: 'Ahead' }
    }
  ])
  assert.ok(ahead!.status === 'ok' && ahead!.version === 1)
  const [row] = await db.$client<{ edited_at: string }[]>`select edited_at from gym.workouts where id = 'w9'`
  assert.ok(Number(row!.edited_at) <= Date.now())
  await new Promise(r => setTimeout(r, 5))
  // made elsewhere on version 0 (it had not seen the first), a moment later on a right clock
  const [later] = await applyChanges(db, [
    { opId: 'ahead-2', kind: 'workout', id: 'w9', baseVersion: 0, at: Date.now(), data: { ...w9, name: 'Later' } }
  ])
  assert.ok(later!.status === 'ok' && later!.version === 2)
})

test('a deletion leaves a tombstone, beats an older edit and loses to a newer one', async () => {
  const [del] = await applyChanges(db, [
    { opId: 'op5', kind: 'workout', id: 'w3', baseVersion: 3, at: 4000, deleted: true }
  ])
  assert.ok(del!.status === 'ok' && del!.version === 4)
  assert.ok(!((await loadProfile(db)) as { workouts: { id: string }[] }).workouts.some(w => w.id === 'w3'))
  const [stale] = await applyChanges(db, [
    { opId: 'op6', kind: 'workout', id: 'w3', baseVersion: 3, at: 3500, data: w3 }
  ])
  assert.ok(stale!.status === 'kept' && stale!.record.deleted)
  const [back] = await applyChanges(db, [
    { opId: 'op7', kind: 'workout', id: 'w3', baseVersion: 3, at: 5000, data: w3 }
  ])
  assert.ok(back!.status === 'ok' && back!.version === 5)
})

test('an imported record loses to any edit of it', async () => {
  const [r] = await applyChanges(db, [
    { opId: 'op8', kind: 'routine', id: 'r1', baseVersion: 0, at: 1, data: { id: 'r1', name: 'Push A' } }
  ])
  assert.equal(r!.status, 'ok')
})

test('a change that is not one is refused on its own, the rest of the batch goes ahead', async () => {
  const out = await applyChanges(db, [
    { opId: 'bad', kind: 'nope' as never, id: 'x', baseVersion: 0, at: 1, data: {} },
    { opId: 'op9', kind: 'map_entry', id: 'exWeights:squat', baseVersion: 0, at: 6000, data: { w: 120 } },
    { opId: 'bad2', kind: 'map_entry', id: 'nocolon', baseVersion: 0, at: 1, data: {} }
  ])
  assert.deepEqual(
    out.map(r => r.status),
    ['invalid', 'ok', 'invalid']
  )
  assert.deepEqual(((await loadProfile(db)) as { exWeights: Record<string, unknown> }).exWeights.squat, { w: 120 })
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

test('writeProfile changes only what differs, and deletes what the document no longer has', async () => {
  const before = await loadProfile(db)
  assert.equal(await writeProfile(db, before), 0, 'the same document writes nothing')
  const cursor = await currentCursor(db)
  const next = { ...before, unit: 'lb', routines: (before.routines as unknown[]).slice(0, -1) }
  assert.equal(await writeProfile(db, next, 7000), 2)
  const changed = await changesSince(db, cursor)
  assert.deepEqual(changed.records.map(r => [r.kind, r.id, r.deleted]).sort(), [
    ['routine', 'r1', true],
    ['setting', 'unit', false]
  ])
  assert.equal((await loadProfile(db)).unit, 'lb')
})

test('writeDiff writes only what the writer changed, and places a new item between its neighbours', async () => {
  const before = await loadProfile(db)
  // A device writes a record the document writer never saw.
  const [dev] = await applyChanges(db, [
    {
      opId: 'dev-x',
      kind: 'weigh_in',
      id: '2026-12-09',
      baseVersion: 0,
      at: 8000,
      ord: 10,
      data: { d: '2026-12-09', w: 80 }
    }
  ])
  assert.equal(dev!.status, 'ok')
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

void test('a record of every kind can be deleted, and its tombstone reaches the other devices', async () => {
  const recs = splitProfile(SAMPLE)
  assert.deepEqual([...new Set(recs.map(r => r.kind))].sort(), KINDS.filter(k => k !== 'equipment_profile').sort())
  const all = [...recs, { kind: 'equipment_profile' as const, id: 'e1', ord: 1, data: { id: 'e1', name: 'Home' } }]
  await writeProfile(db, { ...SAMPLE, equipProfiles: [{ id: 'e1', name: 'Home' }] })
  const from = await currentCursor(db)
  const versions = new Map((await changesSince(db, 0, 5000)).records.map(r => [r.kind + ' ' + r.id, r.version]))
  const changes = all.map((r, i) => ({
    opId: `del-${i}`,
    kind: r.kind,
    id: r.id,
    baseVersion: versions.get(r.kind + ' ' + r.id) ?? 0,
    at: Date.now(),
    deleted: true
  }))
  const results = await applyChanges(db, changes)
  assert.deepEqual(
    results.filter(r => r.status !== 'ok'),
    []
  )
  const gone = (await changesSince(db, from, 5000)).records
  assert.equal(gone.filter(r => r.deleted).length, all.length)
  const [row] = await db.$client`select map, key from gym.map_entries where id = 'exWeights:bench'`
  assert.deepEqual({ ...row }, { map: 'exWeights', key: 'bench' })
})

// An app from before the one call sends an item placed anew because another took its place with 0: no edit.
void test('a change on the current version never makes the record look older than its last edit', async () => {
  const w8 = { ...w3, id: 'w8' }
  const send = (opId: string, baseVersion: number, at: number, ord: number, name: string) =>
    applyChanges(db, [{ opId, kind: 'workout', id: 'w8', baseVersion, at, ord, data: { ...w8, name } }]).then(r => r[0])
  await send('place-1', 0, 3000, 8, 'Edited')
  const placed = await send('place-2', 1, 0, 9, 'Edited')
  assert.ok(placed?.status === 'ok' && placed.version === 2)
  assert.equal((await send('place-3', 1, 2000, 8, 'Older'))?.status, 'kept')
  assert.equal((await send('place-4', 1, 3500, 8, 'Later'))?.status, 'ok')
  // Placing it is on a version that is no longer there: the edit stays.
  assert.equal((await send('place-5', 2, 0, 10, 'Edited'))?.status, 'kept')
})

void test('a record deleted twice is deleted since the last time: an edit made in between does not bring it back', async () => {
  const send = (opId: string, baseVersion: number, at: number, rest: { deleted: true } | { data: unknown }) =>
    applyChanges(db, [{ opId, kind: 'workout', id: 'w12', baseVersion, at, ord: 9, ...rest }]).then(r => r[0])
  const w12 = { ...w3, id: 'w12' }
  await send('twice-1', 0, 1000, { data: w12 })
  assert.equal((await send('twice-2', 1, 2000, { deleted: true }))?.status, 'ok')
  const again = await send('twice-3', 1, 4000, { deleted: true })
  assert.ok(again?.status === 'ok' && again.version === 2)
  assert.equal((await send('twice-4', 1, 3000, { data: { ...w12, name: 'Between' } }))?.status, 'kept')
  assert.equal((await send('twice-5', 1, 5000, { data: { ...w12, name: 'After' } }))?.status, 'ok')
})

void test('a record says which unit it was written in, and a change in the unit the profile is no longer in is not written', async () => {
  const at = Date.now()
  const w = (id: string, kg: number) => ({ ...w3, id, entries: [{ id: 'squat', sets: [{ w: kg, r: 5 }] }] })
  const find = async (kind: string, id: string) =>
    (await changesSince(db, 0, 5000)).records.find(r => r.kind === kind && r.id === id)
  const versionOf = async (kind: string, id: string) => (await find(kind, id))?.version ?? 0
  const unitOf = async (id: string) => (await find('workout', id))?.unit
  await writeProfile(db, { ...SAMPLE, workouts: [w('u1', 100), w('u2', 60)] }, 1000)
  const from = await currentCursor(db)
  const change = (opId: string, kind: 'workout' | 'setting', id: string, baseVersion: number, rest: object) => ({
    opId,
    kind,
    id,
    baseVersion,
    at,
    ...rest
  })

  // A switch of the unit, and one of the two workouts converted: only that one is in the new unit.
  const [unit] = await applyChanges(db, [
    change('unit-1', 'setting', 'unit', await versionOf('setting', 'unit'), { data: 'lb' }),
    change('unit-2', 'setting', 'unitSet', 0, { data: { at, convert: true } }),
    change('unit-3', 'workout', 'u1', await versionOf('workout', 'u1'), { at: 0, data: w('u1', 220.5), unit: 'lb' })
  ])
  assert.equal(unit?.status, 'ok')
  assert.equal(await unitOf('u1'), 'lb')
  assert.equal(await unitOf('u2'), 'kg')

  // A device that has not heard of it: not written and not remembered, so the same change goes in after a switch back.
  const late = change('unit-4', 'workout', 'u3', 0, { data: w('u3', 80), unit: 'kg' })
  assert.deepEqual(await applyChanges(db, [late]), [{ opId: 'unit-4', status: 'invalid', error: OTHER_UNIT }])
  assert.equal(await find('workout', 'u3'), undefined)
  // An older app says no unit: written, as being in the profile's.
  await applyChanges(db, [change('unit-5', 'workout', 'u4', 0, { data: w('u4', 90) })])
  assert.equal(await unitOf('u4'), 'lb')
  // A record deleted stays in the unit it was in.
  await applyChanges(db, [change('unit-6', 'workout', 'u2', await versionOf('workout', 'u2'), { deleted: true })])
  assert.equal(await unitOf('u2'), 'kg')

  // Only the label is switched: every number is in that unit as it stands, and no record is another version for it. A
  // device that was told it converted (`exchange`) hears of it again.
  const { seq = 0, version } = (await find('workout', 'u1')) ?? {}
  await applyChanges(db, [
    change('unit-7', 'setting', 'unit', await versionOf('setting', 'unit'), { data: 'kg' }),
    change('unit-8', 'setting', 'unitSet', await versionOf('setting', 'unitSet'), { data: { at, convert: false } })
  ])
  const all = (await changesSince(db, from, 5000)).records
  assert.deepEqual([...new Set(all.map(r => r.unit))], ['kg'])
  const u1 = all.find(r => r.id === 'u1')
  assert.equal(u1?.version, version)
  assert.ok((u1?.seq ?? 0) > seq)
  assert.equal((await applyChanges(db, [late]))[0]?.status, 'ok')
})

void test('a document written whole is in its own unit', async () => {
  const unitsOf = async () => [...new Set((await changesSince(db, 0, 5000)).records.map(r => r.unit))]
  const S = await loadProfile(db)
  await writeDiff(db, S, { ...S, unit: 'lb' })
  assert.deepEqual(await unitsOf(), ['lb'])
  await writeProfile(db, { ...S, unit: 'kg' })
  assert.deepEqual(await unitsOf(), ['kg'])
})
