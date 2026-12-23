// The whole sync in one call (exchange, #502), on a real Postgres: the later edit wins, whichever way it came in, all
// of a call is done or nothing, and a list put in another order wins over nothing but the order. Needs Docker.
import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { startPostgres } from '@forklift/test-postgres'
import {
  AHEAD,
  TABLE_NAMES,
  applyChanges,
  changesSince,
  exchange,
  loadProfile,
  migrate,
  noteStart,
  openDb,
  serverStart,
  switchUnit,
  writeDiff
} from '../index.ts'
import type { Db, Exchange, RecordEdit } from '../index.ts'

let pg: Awaited<ReturnType<typeof startPostgres>>
let db: Db
let T = 0 // a time some while ago, for the edits to be counted from

before(async () => {
  pg = await startPostgres()
  db = openDb(pg.url)
  await migrate(db)
})
beforeEach(async () => {
  await db.$client.unsafe(`truncate ${Object.values(TABLE_NAMES).join(', ')}, core.sync_ops, core.server_starts`)
  await noteStart(db)
  T = Date.now() - 1_000_000
})
after(async () => {
  await db?.$client.end()
  await pg?.stop()
})

type Doc = Record<string, unknown>
type Named = { id: string; name: string }
const say = (edits: Partial<RecordEdit>[], more: Partial<Exchange> = {}) =>
  exchange(db, { unit: 'kg', since: 0, edits, ...more })
const routine = (id: string, name: string, at: number, ord = 0, movedAt = at): RecordEdit => ({
  kind: 'routine',
  id,
  at,
  data: { id, name, ex: [] },
  ord,
  movedAt
})
const gone = (e: RecordEdit, at: number): RecordEdit => ({ ...e, at, deleted: true, data: null })
const setting = (id: string, data: unknown, at: number): RecordEdit => ({ kind: 'setting', id, at, data })
const names = async () => ((await loadProfile(db)).routines as Named[]).map(r => r.name).join(' ')
const find = (records: { id: string }[], id: string) => records.find(r => r.id === id) as RecordEdit | undefined
/** The name in a routine that was answered, and the weight of the first set of a workout. */
const nameIn = (records: { id: string }[], id: string) => (find(records, id)?.data as Named | undefined)?.name
const weightIn = (r?: RecordEdit) =>
  (r?.data as { entries: { sets: { w: number }[] }[] } | undefined)?.entries[0]?.sets[0]?.w
const old = (id: string, baseVersion: number, at: number, name: string, ord = 0) => ({
  opId: `${id}-${baseVersion}-${at}`,
  kind: 'routine' as const,
  id,
  baseVersion,
  at,
  ord,
  data: { id, name, ex: [] }
})

test('later is written, the same time is the same edit, and earlier hears what is there', async () => {
  const first = await say([routine('r1', 'one', T)])
  assert.deepEqual([first.written, first.refused, first.more], [1, [], false])
  // What it sent is not said back; the unit, which the first call of a profile says for it, is.
  assert.deepEqual(
    first.records.map(r => r.id),
    ['unit']
  )
  const { cursor: since } = first

  const again = await say([routine('r1', 'one', T)], { since })
  assert.deepEqual([again.written, again.records, again.cursor], [0, [], since])

  const later = await say([routine('r1', 'two', T + 2)], { since })
  assert.deepEqual([later.written, later.records], [1, []])
  assert.ok(later.cursor > since)

  // Also when the device has read past it.
  const earlier = await say([routine('r1', 'late', T + 1)], { since: later.cursor })
  assert.equal(earlier.written, 0)
  assert.deepEqual(earlier.records, [{ ...routine('r1', 'two', T + 2, 0, T + 2), deleted: false }])
  assert.equal(earlier.cursor, later.cursor)
  assert.equal(await names(), 'two')

  // Two edits of the very same moment: the one that was first stays, and the other device is told.
  const tie = await say([routine('r1', 'other', T + 2)], { since: later.cursor })
  assert.deepEqual(nameIn(tie.records, 'r1'), 'two')
})

test('a deletion is an edit like any other', async () => {
  const r1 = routine('r1', 'one', T)
  await say([r1])
  assert.equal((await say([gone(r1, T + 5)])).written, 1)
  const lost = await say([routine('r1', 'before', T + 4, 0, T)])
  assert.deepEqual([lost.written, find(lost.records, 'r1')?.deleted, find(lost.records, 'r1')?.at], [0, true, T + 5])
  // Deleted elsewhere as well, later: an edit from between the two does not bring it back.
  const { cursor: since } = lost
  assert.equal((await say([gone(r1, T + 9)], { since })).written, 1)
  assert.equal((await say([routine('r1', 'between', T + 7, 0, T)], { since })).written, 0)
  assert.equal((await say([routine('r1', 'after', T + 10)], { since })).written, 1)
  assert.equal(await names(), 'after')

  // One made and deleted before the server heard of it: the call with it in may still be on its way.
  const r2 = routine('r2', 'short', T)
  assert.equal((await say([gone(r2, T + 1)])).written, 1)
  assert.equal((await say([r2])).written, 0)
  // Every kind, the ones with columns of their own too.
  const none = [
    gone({ kind: 'map_entry', id: 'exNotes:bench', at: 0 }, T),
    gone({ kind: 'day_note', id: '2026-12-01', at: 0 }, T)
  ]
  assert.deepEqual((await say(none)).refused, [])
})

test('an order is weighed apart from what is in the records', async () => {
  const [r1, r2] = [routine('r1', 'one', T, 0), routine('r2', 'two', T, 1)]
  const { cursor: since } = await say([r1, r2, routine('r3', 'three', T, 2)])
  // One device puts the first one last; another, that has not heard of it, had renamed it before.
  const moved = await say([{ ...r1, ord: 3, movedAt: T + 20 }], { since })
  assert.deepEqual([moved.written, moved.records], [1, []])
  const edited = await say([{ ...r1, at: T + 10, data: { id: 'r1', name: 'renamed', ex: [] } }], { since })
  assert.equal(edited.written, 1)
  assert.equal(await names(), 'two three renamed')
  // Its place is not what it sent, so it hears the whole record.
  assert.deepEqual(edited.records, [
    {
      kind: 'routine',
      id: 'r1',
      at: T + 10,
      deleted: false,
      data: { id: 'r1', name: 'renamed', ex: [] },
      ord: 3,
      movedAt: T + 20
    }
  ])
  // The other way round: moved on a device that has not heard of the edit.
  const both = await say([{ ...r1, ord: 0.5, movedAt: T + 30 }], { since })
  assert.deepEqual([both.written, find(both.records, 'r1')?.at, find(both.records, 'r1')?.ord], [1, T + 10, 0.5])
  assert.equal(await names(), 'renamed two three')
  // Moved where it was deleted: it stays deleted.
  await say([gone(r2, T + 40)], { since })
  const kept = await say([{ ...r2, ord: 9, movedAt: T + 50 }], { since })
  assert.equal(find(kept.records, 'r2')?.deleted, true)
  assert.equal(await names(), 'renamed three')
})

test('an assistant in between: what it wrote is later, what it only moved is not edited', async () => {
  const { cursor: since } = await say([
    routine('r1', 'one', T, 0),
    routine('r2', 'two', T, 1),
    routine('r3', 'three', T, 2),
    setting('restSec', 90, T)
  ])
  const S = await loadProfile(db)
  const [a, b, c] = S.routines as [Named, Named, Named]
  await writeDiff(db, S, { ...S, restSec: 120, routines: [c, a, { ...b, name: 'by the assistant' }] })
  // Edits a phone made before that, without a connection.
  const back = await say(
    [routine('r3', 'by the phone', T + 5, 2, T), routine('r2', 'lost', T + 5, 1, T), setting('restSec', 60, T + 5)],
    { since }
  )
  assert.equal(back.written, 1)
  assert.equal(await names(), 'by the phone one by the assistant')
  assert.equal((await loadProfile(db)).restSec, 120)
  assert.deepEqual(back.records.map(r => r.id).sort(), ['r2', 'r3', 'restSec'])

  // Its write is later than what it was made on, also when that has a time ahead of the server's.
  const ahead = Date.now() + 5000
  await say([routine('r1', 'soon', ahead)])
  const now = await loadProfile(db)
  await writeDiff(db, now, { ...now, routines: (now.routines as Named[]).map(r => ({ ...r, name: 'last' })) })
  assert.equal((await say([routine('r1', 'soon', ahead)])).written, 0)
  assert.equal(await names(), 'last last last')
})

test('beside an app that sends versions: both ways give the same end', async () => {
  const { cursor: since } = await say([routine('r1', 'one', T, 0), routine('r2', 'two', T, 1)])
  // The old app edits on the version it has, by a clock that is behind: it saw that version, so it is later.
  const [slow] = await applyChanges(db, [old('r1', 1, T - 500, 'old app')])
  assert.equal(slow?.status, 'ok')
  const told = await say([routine('r1', 'one', T, 0)], { since })
  assert.deepEqual([told.written, find(told.records, 'r1')?.at], [0, T + 1])

  // The new one edits; the old app's earlier edit, on the version before that, is kept out, and its later one goes in.
  await say([routine('r1', 'new app', T + 100, 0, T)], { since })
  assert.equal((await applyChanges(db, [old('r1', 2, T + 50, 'too old')]))[0]?.status, 'kept')
  assert.equal((await applyChanges(db, [old('r1', 2, T + 150, 'newest')]))[0]?.status, 'ok')
  assert.equal((await say([routine('r1', 'late', T + 120, 0, T)], { since })).written, 0)

  // It sends a record it only moved whole: that is no edit, and an edit from before it still goes in.
  assert.equal((await applyChanges(db, [old('r2', 1, T + 200, 'two', -1)]))[0]?.status, 'ok')
  assert.equal(await names(), 'two newest')
  const edited = await say([routine('r2', 'edited before', T + 180, 1, T)], { since })
  assert.deepEqual([edited.written, find(edited.records, 'r2')?.ord], [1, -1])
  // And one of the old app's own, that did not know of the move either: its edit goes in, and it is told the place.
  await applyChanges(db, [old('r2', 3, T + 300, 'edited before', 5)])
  const [half] = await applyChanges(db, [old('r2', 3, T + 250, 'old app too', -1)])
  assert.ok(half?.status === 'kept')
  assert.deepEqual([(half.record.data as Named).name, half.record.ord], ['old app too', 5])
  assert.equal(await names(), 'newest old app too')

  // What a switch in an old app only converted (sent at 0) keeps the time of its last edit.
  const seen = find((await say([])).records, 'r2')
  const version = (await changesSince(db, 0)).records.find(r => r.id === 'r2')?.version ?? 0
  await applyChanges(db, [old('r2', version, 0, 'converted', 5)])
  const now = find((await say([])).records, 'r2') as RecordEdit
  assert.deepEqual([now.at, now.movedAt, nameIn([now], 'r2')], [seen?.at, seen?.movedAt, 'converted'])
})

test('a new record made on several devices at the same moment is that of the latest edit', async () => {
  // No row to lock yet, so only the profile's lock keeps them apart.
  for (let i = 0; i < 20; i++) {
    const answers = await Promise.all([3, 2, 1].map(n => say([routine(`new${i}`, `by ${n}`, T + n)])))
    assert.equal(nameIn((await say([])).records, `new${i}`), 'by 3')
    // An earlier one that came later hears of it.
    for (const [n, a] of answers.entries()) if (!a.written) assert.ok((find(a.records, `new${i}`)?.at ?? 0) > T + 3 - n)
  }
})

test('a record deleted on two devices: the later time reaches the others, and an edit made on it is later', async () => {
  const note = (at: number, data?: string): RecordEdit => ({
    kind: 'map_entry',
    id: 'exNotes:squat',
    at,
    data,
    deleted: data === undefined
  })
  await say([note(T, 'one')])
  const heard = await say([note(T + 5)])
  await say([note(T + 9)])
  const told = find((await say([], { since: heard.cursor })).records, 'exNotes:squat')
  assert.deepEqual([told?.at, told?.deleted], [T + 9, true])
  assert.equal((await say([note((told?.at ?? 0) + 1, 'again')])).written, 1)
})

test('an assistant that moves several at once: whatever has another place by then was given it at that time', async () => {
  const ids = ['a', 'b', 'c', 'd', 'e', 'f']
  await say(ids.map((id, i) => routine(id, id, T, i)))
  const S = await loadProfile(db)
  const was = S.routines as Named[]
  const order = ['d', 'e', 'a', 'b', 'c', 'f']
  await writeDiff(db, S, { ...S, routines: order.map(id => was.find(r => r.id === id)) }, T + 100)
  assert.equal(await names(), 'd e a b c f')
  const now = (await say([])).records.filter(r => r.kind === 'routine')
  for (const r of now) assert.deepEqual([r.at, r.movedAt], [T, r.ord === ids.indexOf(r.id) ? T : T + 100], r.id)
  // An older move of a phone that was offline changes nothing of it.
  await say([routine('b', 'b', T, -5, T + 50)])
  assert.equal(await names(), 'd e a b c f')
})

test('two devices at the same moment take turns, and the later edit stays', async () => {
  for (let i = 0; i < 20; i++) {
    const at = T + i * 10
    const answers = await Promise.all([1, 2, 3].map(n => say([routine('r1', `${i}.${n}`, at + n)])))
    assert.equal(await names(), `${i}.3`)
    // Whoever came after a later one hears of it, and nobody hears of a write that is not there yet.
    for (const [n, a] of answers.entries()) {
      const r1 = find(a.records, 'r1')
      assert.ok(r1 ? r1.at > at + n + 1 || a.written === 1 : a.written === 1)
    }
  }
})

test('pages: everything comes once, and what lost comes at once', async () => {
  const many = Array.from({ length: 7 }, (_, i) => routine(`r${i}`, `n${i}`, T, i))
  await say(many)
  const got: string[] = []
  let since = 0
  let read = 0
  let start: string | null = null
  // The device sends an edit with the first page, and one that loses, of a record that is pages away.
  let edits = [routine('mine', 'mine', T, 9), routine('r6', 'loses', T - 5, 6, T)]
  for (let i = 0; i < 10; i++) {
    const page = await say(edits, { since, limit: 3, ...(start ? { heard: { start, read } } : {}) })
    if (!i) assert.equal(nameIn(page.records, 'r6'), 'n6')
    // Its own write is past the page: it says so, for a restored server to be told by.
    assert.ok(page.read >= page.cursor && page.read >= read)
    if (!i) assert.ok(page.read > page.cursor)
    ;({ read, start } = page)
    got.push(...page.records.map(r => r.id))
    since = page.cursor
    edits = []
    if (!page.more) break
  }
  assert.deepEqual([...new Set(got)].sort(), ['mine', 'r0', 'r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'unit'])
  assert.deepEqual((await say([], { since })).records, [])
})

test('a failure halfway leaves everything as it was, and the same call goes in later', async () => {
  const { cursor: since } = await say([routine('r1', 'one', T)])
  await db.$client.unsafe(`
    create function gym.test_fail() returns trigger language plpgsql as $$ begin raise exception 'the disk is full' using errcode = '53100'; end $$;
    create trigger test_fail before insert or update on gym.routines for each row when (new.id = 'r3') execute function gym.test_fail()`)
  const edits = [routine('r1', 'changed', T + 1), routine('r2', 'two', T, 1), routine('r3', 'three', T, 2)]
  await assert.rejects(say(edits, { since }), /disk is full/)
  assert.equal(await names(), 'one')
  assert.deepEqual((await say([], { since })).records, [])
  await db.$client.unsafe('drop function gym.test_fail cascade')
  assert.equal((await say(edits, { since })).written, 3)
  assert.equal(await names(), 'changed two three')
})

test('what is no record, or cannot be kept, is refused by itself', async () => {
  const bad = [
    null,
    { ...routine('x', 'x', T), kind: 'nonsense' },
    { ...routine('', 'x', T) },
    { ...routine('nul\u0000', 'x', T) },
    { ...routine('x', 'x', T), kind: 'toString' },
    { ...routine('x', 'x', T), kind: 'constructor' },
    { ...routine('x', 'x', T), deleted: 'false' },
    { ...routine('x', 'x', 1.5) },
    { ...routine('x', 'x', T), movedAt: -1 },
    { kind: 'routine', id: 'x', at: T },
    { kind: 'map_entry', id: 'nomap', at: T, data: 1 },
    // Postgres keeps neither.
    routine('nul', 'a\u0000b', T),
    { kind: 'workout', id: 'day', at: T, data: { id: 'day', d: '2026-02-31' } },
    // The unit is switched with everything that has to follow it.
    setting('unit', 'lb', T),
    setting('unit', 'kg', T),
    setting('unitSet', { at: T, convert: true }, T)
  ] as Partial<RecordEdit>[]
  const out = await say([...bad, routine('r1', 'fine', T)])
  assert.deepEqual([out.written, out.refused.length], [1, bad.length])
  assert.equal(await names(), 'fine')
  assert.equal((await loadProfile(db)).unit, 'kg')
})

test('a time ahead of the server is refused, so that an edit keeps the time it is known by', async () => {
  const hour = Date.now() + 3_600_000
  const out = await say([routine('r1', 'ahead', hour), routine('r2', 'fine', T)])
  assert.deepEqual(out.refused, [{ kind: 'routine', id: 'r1', error: AHEAD }])
  assert.equal(await names(), 'fine')
  // A record that is itself ahead, after the server's clock was put right, can still be edited.
  await db.$client`update gym.routines set edited_at = ${hour} where id = 'r2'`
  assert.equal((await say([routine('r2', 'on top', hour + 1, 0, T)])).written, 1)
})

test('while the profile is in the other unit nothing is written, and the device hears of the switch', async () => {
  const lift = (w: number, at: number): RecordEdit => ({
    kind: 'workout',
    id: 'w1',
    at,
    data: { id: 'w1', d: '2026-12-01', entries: [{ id: '0025', sets: [{ w, r: 5 }] }] },
    ord: 0,
    movedAt: T
  })
  const { cursor: since, unit } = await say([lift(100, T)])
  assert.deepEqual([unit?.unit, unit?.convert], ['kg', true])
  await switchUnit(db, 'lb', true)
  const out = await say([lift(110, T + 5)], { since })
  assert.deepEqual([out.written, out.refused, out.unit?.unit, out.unit?.convert], [0, [], 'lb', true])
  // Converted is not edited: the time is the one it had.
  const told = find(out.records, 'w1')
  assert.deepEqual([told?.at, weightIn(told)], [T, 220.5])
  assert.equal((await say([lift(242.5, T + 5)], { since: out.cursor, unit: 'lb' })).written, 1)

  // An app that switches by itself, and stopped halfway: what it left in the old unit is told in the new one.
  await applyChanges(db, [
    { opId: 'u1', kind: 'setting', id: 'unit', baseVersion: 2, at: Date.now(), data: 'kg' },
    { opId: 'u2', kind: 'setting', id: 'unitSet', baseVersion: 1, at: Date.now(), data: { at: 1, convert: true } }
  ])
  const half = find((await say([])).records, 'w1')
  assert.deepEqual([half?.at, weightIn(half)], [T + 5, 110])
})

test('the unit of a new profile is the first device’s, also when its records come in several calls', async () => {
  assert.equal((await say([], { unit: 'lb' })).unit, null)
  // Nothing of it was taken: it is still nobody's.
  const none = await say([routine('r1', 'ahead', Date.now() + 3_600_000)], { unit: 'lb' })
  assert.deepEqual([none.refused.length, none.unit], [1, null])
  const one = await say([routine('r1', 'one', T)], { unit: 'lb' })
  assert.equal(one.unit?.unit, 'lb')
  assert.equal((await say([routine('r2', 'two', T, 1)], { unit: 'lb' })).written, 1)
  // One that has records and never said a unit is in kg.
  await db.$client`delete from gym.settings`
  const kg = await say([routine('r3', 'three', T, 2)], { unit: 'lb' })
  assert.deepEqual([kg.written, kg.unit?.unit, kg.unit?.at], [0, 'kg', 0])
  // Also once a device in kg wrote to it: a switch another one remembers is later, and can be made again.
  const own = await say([routine('r3', 'three', T, 2)])
  assert.deepEqual([own.written, own.unit?.unit], [1, 'kg'])
  assert.equal((await switchUnit(db, 'lb', true, T)).unit, 'lb')
})

test('a server put back: the device sends all it has with the times it knows, and only what was lost goes in', async () => {
  const all = [routine('r1', 'one', T, 0), routine('r2', 'two', T, 1), routine('r3', 'three', T, 2)]
  const first = await say(all)
  const heardAt = { start: first.start as string, read: first.read }
  await noteStart(db)
  const tables = Object.values(TABLE_NAMES)
  await db.$client.unsafe(
    'create schema backup; ' +
      [...tables, 'core.server_starts'].map(t => `create table backup.${t.replace('.', '_')} as table ${t}`).join('; ')
  )
  const heard = await serverStart(db, heardAt)
  assert.equal(heard.putBackTo, null)

  // After the backup: an edit, a deletion, a new one, and another order.
  const later = [
    routine('r1', 'edited', T + 10, 0, T),
    gone(routine('r2', 'two', T, 1), T + 10),
    routine('r3', 'three', T, -1, T + 10),
    routine('r4', 'new', T + 10, 4)
  ]
  const before = await say(later, { since: first.cursor, heard: heardAt })
  assert.deepEqual([before.putBackTo, before.written], [null, 4])

  await db.$client.unsafe(
    `truncate ${tables.join(', ')}, core.server_starts; ` +
      [...tables, 'core.server_starts']
        .map(t => `insert into ${t} select * from backup.${t.replace('.', '_')}`)
        .join('; ')
  )
  await noteStart(db)
  // A switch from before the last one is not made again.
  assert.equal((await switchUnit(db, 'lb', true, 1)).unit, 'kg')
  // Switched to lb right after: a conversion wins over nothing. And an assistant writes one of them.
  await switchUnit(db, 'lb', true)
  const S = await loadProfile(db)
  await writeDiff(db, S, {
    ...S,
    routines: (S.routines as Doc[]).map(r => (r.id === 'r1' ? { ...r, name: 'since' } : r))
  })

  const told = await say([], {
    since: before.cursor,
    heard: { start: before.start as string, read: before.read },
    unit: 'lb'
  })
  assert.equal(told.putBackTo, first.read)
  assert.deepEqual(told.records.map(r => r.id).sort(), ['r1', 'r2', 'r3', 'unit', 'unitSet'])
  const back = await say(later, {
    since: told.cursor,
    heard: { start: told.start as string, read: told.read },
    unit: 'lb'
  })
  assert.deepEqual([back.putBackTo, back.written], [null, 3])
  assert.deepEqual(
    back.records.map(r => r.id),
    ['r1']
  )
  assert.equal(await names(), 'three since new')
  await db.$client.unsafe('drop schema backup cascade')
})

test('a switch of the unit that an answer told of counts as read, while its record is still pages away', async () => {
  const first = await say([routine('r1', 'one', T), routine('r2', 'two', T, 1)])
  await switchUnit(db, 'lb', true)
  const page = await say([], { limit: 1 })
  assert.deepEqual([page.more, page.unit?.unit], [true, 'lb'])
  assert.ok(page.read >= (page.unit?.seq ?? Infinity), 'the switch is read')
  // Put back to before the switch, and to after all the records of that page: the device hears of it.
  await db.$client`delete from core.server_starts`
  await db.$client`insert into core.server_starts (id, cursor) values (${`${Date.now() + 1}-back`}, ${first.read})`
  const told = await say([], { heard: { start: page.start as string, read: page.read } })
  assert.equal(told.putBackTo, first.read)
})

test('put back between two pages to before an edit of a record that was on the first: the device hears of it', async () => {
  const backup = await say([routine('r1', 'before', T), routine('r2', 'two', T, 1), routine('r3', 'three', T, 2)])
  await say([routine('r1', 'lost with the server', T + 1)])
  const page = await say([], { limit: 2 })
  assert.deepEqual([page.more, page.records.some(r => r.id === 'r1')], [true, false])
  assert.ok(page.cursor <= backup.read, 'the page itself is all in the backup')
  await db.$client`insert into core.server_starts (id, cursor) values (${`${Date.now() + 1}-back`}, ${backup.read})`
  const told = await say([], { since: page.cursor, heard: { start: page.start as string, read: page.read } })
  assert.equal(told.putBackTo, backup.read)
  assert.ok(told.records.some(r => r.id === 'r1'))
})

test('a lost switch is made again with its time, also to the unit the profile is in, and an older one is not', async () => {
  const { unit } = await say([routine('r1', 'one', T)])
  const at = (unit?.at ?? 0) + 5
  while (Date.now() < at + 5) await new Promise(res => setTimeout(res, 1))
  // The later of two lost switches went back to kg, which the backup is in.
  const is = await switchUnit(db, 'kg', true, at)
  assert.deepEqual([is.unit, is.at], ['kg', at])
  assert.deepEqual(await switchUnit(db, 'lb', true, at - 1), is)
  assert.deepEqual(await switchUnit(db, 'kg', true, at), is)
  assert.equal((await switchUnit(db, 'lb', true, at + 1)).at, at + 1)
})

test('a record an old app left in the other unit is told anew when the switch it waited for is turned back', async () => {
  const lift: RecordEdit = {
    kind: 'workout',
    id: 'w1',
    at: T,
    data: { id: 'w1', d: '2026-12-01', entries: [{ id: '0025', sets: [{ w: 180, r: 5 }] }] },
    ord: 0,
    movedAt: T
  }
  const old = async (id: string, baseVersion: number, data: unknown) =>
    applyChanges(db, [{ opId: `${id}-${baseVersion}`, kind: 'setting', id, baseVersion, at: Date.now(), data }])
  await say([lift])
  // The old app switched to lb and has not converted the workout yet: it is told in lb, and stays there in kg.
  await old('unit', 1, 'lb')
  await old('unitSet', 0, { at: 1, convert: true })
  const lb = await say([], { unit: 'lb' })
  assert.equal(weightIn(find(lb.records, 'w1')), 397)
  await switchUnit(db, 'kg', true)
  await switchUnit(db, 'lb', false)
  const back = await say([], { unit: 'lb', since: lb.cursor })
  assert.equal(weightIn(find(back.records, 'w1')), 180)

  // And when the old app itself says it is only the label, after the unit.
  await old('unit', 3, 'kg')
  const half = await say([], { since: back.cursor })
  assert.equal(weightIn(find(half.records, 'w1')), undefined)
  await old('unitSet', 3, { at: Date.now(), convert: false })
  const label = await say([], { since: half.cursor })
  assert.equal(weightIn(find(label.records, 'w1')), 180)
})
