// Two requests at once on a real Postgres: a device's edits sent twice, two token writes over one revision, and
// a revision read while a device's change is not committed yet (#192); one record made on two devices,
// and a pull while two devices write (#426). Needs Docker.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { startPostgres } from '@forklift/test-postgres'
import * as mod from '../index.ts'
import { openDb, migrate, exchange, loadProfile, changesSince, currentCursor, writeDiff } from '../index.ts'
import type { Db, RecordEdit } from '../index.ts'
import { fill } from './fill.ts'
import { SAMPLE } from './sample.ts'

let pg: Awaited<ReturnType<typeof startPostgres>>
let db: Db
const ROUNDS = 25

before(async () => {
  pg = await startPostgres()
  db = openDb(pg.url)
  await migrate(db)
  await fill(db, SAMPLE)
  // Every connection open before the first round, so the two requests of a round really overlap.
  await Promise.all(Array.from({ length: 5 }, () => db.$client`select pg_sleep(0.05)`))
})
after(async () => {
  await db?.$client.end()
  await pg?.stop()
})

type Named = { id: string; name?: string }
const routinesOf = (S: Record<string, unknown>) => S.routines as Named[]
const renamed = (S: Record<string, unknown>, name: string) => ({
  ...S,
  routines: routinesOf(S).map((r, i) => (i ? r : { ...r, name }))
})

/** The sync call of a device that has read nothing before. */
const send = (...edits: RecordEdit[]) => exchange(db, { unit: 'kg', since: 0, edits })
const seqOf = async (id: string) => (await db.$client`select seq from gym.workouts where id = ${id}`)[0]?.seq as unknown

/** Holds back whoever inserts into `table` with the id `id`, once their row (and its place in the
    sequence) is made and before they commit, until `release`. */
async function holdWrites(id: string) {
  const gate = openDb(pg.url, { max: 1 })
  await gate.$client.unsafe(`
    create or replace function gym.test_gate() returns trigger language plpgsql as $$
    begin perform pg_advisory_xact_lock_shared(424242); return null; end $$;
    create or replace trigger test_gate after insert or update on gym.workouts
      for each row when (new.id = '${id}') execute function gym.test_gate()`)
  await gate.$client`select pg_advisory_lock(424242)`
  return {
    /** Waits until a write is held. */
    reached: async () => {
      for (let i = 0; i < 200; i++) {
        const rows = await gate.$client`
          select 1 from pg_locks where locktype = 'advisory' and objid = 424242 and not granted`
        if (rows.length) return
        await new Promise(r => setTimeout(r, 10))
      }
      throw new Error('no write was held')
    },
    /** Waits until `other` is answered, or waits for a lock behind the write that is held. */
    settledOrBehind: async (other: Promise<unknown>) => {
      const ended = Promise.allSettled([other]).then(() => true)
      for (let i = 0; i < 200; i++) {
        if (await Promise.race([ended, new Promise(r => setTimeout(r, 10, false))])) return
        const rows = await gate.$client`select 1 from pg_locks where not granted`
        if (rows.length > 1) return
      }
      throw new Error('the other write neither ended nor waited')
    },
    release: async () => {
      await gate.$client`select pg_advisory_unlock(424242)`
      await gate.$client`drop trigger if exists test_gate on gym.workouts`
      await gate.$client.end()
    }
  }
}

void test('the same edits sent twice at once, new ones and later ones, are written once', async () => {
  const twice = async (at: number, name: string, ids: string[]) => {
    const edits = ids.map(
      (id, ord): RecordEdit => ({
        kind: 'workout',
        id,
        at,
        ord,
        movedAt: 1000,
        data: { id, d: '2026-12-07', name, entries: [] }
      })
    )
    const answers = await Promise.all([send(...edits), send(...edits), send(...edits)])
    assert.deepEqual(
      answers.map(a => a.written).toSorted((a, b) => a - b),
      [0, 0, ids.length]
    )
    // None of them hears that it lost.
    for (const a of answers) assert.ok(a.records.filter(r => ids.includes(r.id)).every(r => r.at === at))
    const seqs = await Promise.all(ids.map(seqOf))
    await send(...edits)
    assert.deepEqual(await Promise.all(ids.map(seqOf)), seqs)
  }
  for (let i = 0; i < ROUNDS; i++) {
    const ids = [`twice-${i}-a`, `twice-${i}-b`]
    await twice(1000 + i, 'New', ids)
    await twice(2000 + i, 'Changed', ids)
  }
})

void test('two writes over one revision at once: one lands, the other is refused and writes nothing', async () => {
  for (let i = 0; i < ROUNDS; i++) {
    const rev = await currentCursor(db)
    const S = await loadProfile(db)
    const names = [`One ${i}`, `Two ${i}`]
    const done = await Promise.allSettled(names.map(n => writeDiff(db, S, renamed(S, n), Date.now(), rev)))
    const won = done.findIndex(r => r.status === 'fulfilled')
    assert.deepEqual(done.map(r => r.status).sort(), ['fulfilled', 'rejected'])
    const lost = done[1 - won]
    assert.ok(lost?.status === 'rejected' && lost.reason instanceof mod.RevisionMoved)
    assert.equal(routinesOf(await loadProfile(db))[0]?.name, names[won])
  }
})

void test('a write over a revision that moved writes nothing; over the current one it goes in', async () => {
  const rev = await currentCursor(db)
  const S = await loadProfile(db)
  await assert.rejects(writeDiff(db, S, renamed(S, 'Stale'), Date.now(), rev - 1), mod.RevisionMoved)
  assert.equal(await currentCursor(db), rev)
  assert.equal((await writeDiff(db, S, renamed(S, 'Fresh'), Date.now(), rev)).written, 1)
})

// The sequence moves before the write that moved it commits: a revision read right then would
// name a change the profile read beside it does not have, and a write over it would undo it.
void test("a revision to write over waits for a device's change that is not committed yet", async () => {
  const hold = await holdWrites('slow')
  let pushing: ReturnType<typeof send>
  let reading: Promise<[number, Record<string, unknown>]>
  try {
    const data = { id: 'slow', d: '2026-12-08', entries: [] }
    pushing = send({ kind: 'workout', id: 'slow', at: 5000, ord: 99, data })
    await hold.reached()
    reading = mod.settledCursor(db).then(async rev => [rev, await loadProfile(db)])
    const first = await Promise.race([reading.then(() => 'read'), new Promise(r => setTimeout(r, 300, 'waits'))])
    assert.equal(first, 'waits')
  } finally {
    await hold.release()
  }
  const pushed = await pushing
  const [rev, S] = await reading
  assert.deepEqual([pushed.written, pushed.read], [1, rev])
  assert.ok((S.workouts as Named[]).some(w => w.id === 'slow'))
})

const madeOn = (device: string, id: string, at: number): RecordEdit => ({
  kind: 'workout',
  id,
  at,
  data: { id, d: '2026-12-09', name: device, entries: [] }
})
const nameOf = (data: unknown) => (data as Named).name

// Neither device's record was there when the other one looked, so nothing told the second write
// that it had an edit to compare itself with.
void test('one record made on two devices at once: the older edit does not replace the newer one', async () => {
  const hold = await holdWrites('made-twice')
  let newer: ReturnType<typeof send>
  let older: ReturnType<typeof send>
  try {
    newer = send(madeOn('newer', 'made-twice', 2000))
    await hold.reached()
    older = send(madeOn('older', 'made-twice', 1000))
    await hold.settledOrBehind(older)
  } finally {
    await hold.release()
  }
  const [won, lost] = [await newer, await older]
  const made = (await changesSince(db, 0, 10_000)).records.find(r => r.id === 'made-twice')
  assert.equal(nameOf(made?.data), 'newer')
  assert.deepEqual([won.written, lost.written], [1, 0])
  assert.equal(nameOf(lost.records.find(r => r.id === 'made-twice')?.data), 'newer', 'the older one hears what it is')
})

void test('one record made on two devices at once: the newer edit coming second is written over the other', async () => {
  const hold = await holdWrites('made-again')
  let older: ReturnType<typeof send>
  let newer: ReturnType<typeof send>
  try {
    older = send(madeOn('older', 'made-again', 1000))
    await hold.reached()
    newer = send(madeOn('newer', 'made-again', 2000))
    await hold.settledOrBehind(newer)
  } finally {
    await hold.release()
  }
  assert.deepEqual([(await older).written, (await newer).written], [1, 1])
  const made = (await changesSince(db, 0, 10_000)).records.find(r => r.id === 'made-again')
  assert.equal(nameOf(made?.data), 'newer')
})

// The first push has its place in the sequence and is not committed; the second one takes the place
// after it. A pull that got the second alone would ask from past the first ever after.
void test('a pull while two pushes overlap never moves past a change it did not get', async () => {
  const since = await currentCursor(db)
  const hold = await holdWrites('overlap-1')
  let first: ReturnType<typeof send>
  let second: ReturnType<typeof send>
  let page: Awaited<ReturnType<typeof changesSince>> | undefined
  try {
    first = send(madeOn('one', 'overlap-1', 1000))
    await hold.reached()
    second = send(madeOn('two', 'overlap-2', 1000))
    await hold.settledOrBehind(second)
    // It does not wait for either push.
    page = await Promise.race([changesSince(db, since), new Promise<undefined>(r => setTimeout(r, 3000, undefined))])
  } finally {
    await hold.release()
  }
  await Promise.all([first, second])
  assert.ok(page, 'the pull waited for a push')
  const next = await changesSince(db, page.cursor)
  assert.deepEqual([...page.records, ...next.records].map(r => r.id).sort(), ['overlap-1', 'overlap-2'])
})

void test('devices pushing at once while another pulls: it gets every change, and the newest edit of each', async () => {
  const devices = 3
  const other = openDb(pg.url)
  const last = new Map<string, unknown>()
  try {
    let cursor = await currentCursor(db)
    for (let i = 0; i < ROUNDS; i++) {
      // Each device makes the same records in an order of its own, its edits of them at different times.
      const pushes = Array.from({ length: devices }, (_, d) =>
        send(
          ...Array.from({ length: 6 }, (_, n) => (n + d * 2) % 6).map(n =>
            madeOn(`${d}`, `busy-${i}-${n}`, 1000 + ((d + n) % devices))
          )
        )
      )
      const pushed = Promise.all(pushes).then(() => true)
      const pull = async () => {
        const page = await changesSince(other, cursor)
        for (const r of page.records) last.set(r.id, r.data)
        cursor = page.cursor
      }
      do await pull()
      while (!(await Promise.race([pushed, Promise.resolve(false)])))
      await pull()
      for (let n = 0; n < 6; n++)
        assert.equal((Number(nameOf(last.get(`busy-${i}-${n}`))) + n) % devices, devices - 1, `round ${i}, record ${n}`)
    }
  } finally {
    await other.$client.end()
  }
})

void test('a transaction left open by a frozen process does not hold the lock for good', async () => {
  const [set] = await db.$client`show idle_in_transaction_session_timeout`
  assert.equal(set?.idle_in_transaction_session_timeout, '30s')
})
