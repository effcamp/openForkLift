// kg and lb switched on the server (switchUnit, #502), on a real Postgres: the numbers are those core's
// convertStateUnit gives for the whole document, all of it or nothing, beside a token's write and an app that
// still converts by itself. Needs Docker.
import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { withCustom } from '@forklift/core/exercises'
import type { State } from '@forklift/core/model'
import { convertStateUnit } from '@forklift/core/units'
import { startPostgres } from '@forklift/test-postgres'
import {
  KINDS,
  OTHER_UNIT,
  RevisionMoved,
  TABLE_NAMES,
  applyChanges,
  changesSince,
  currentCursor,
  importProfile,
  loadProfile,
  migrate,
  openDb,
  settledCursor,
  switchUnit,
  unitSwitch,
  writeDiff
} from '../index.ts'
import type { Change, Db, Unit } from '../index.ts'

type Doc = Record<string, unknown>
type Lift = { id: string; entries: { id: string; sets: { w: number }[] }[] }

let pg: Awaited<ReturnType<typeof startPostgres>>
let db: Db

const set = (w: number, r = 5) => ({ w, r, done: true })
const lift = (id: string, d: string, w: number, over: Doc = {}) => ({
  id,
  d,
  start: 1,
  end: 2,
  entries: [{ id: '0025', sets: [set(w)] }],
  ...over
})
/** One of everything that holds a weight, and some that holds none. */
const DOC: Doc = {
  unit: 'kg',
  restSec: 90,
  targetW: 78.5,
  rateGoal: { by: 'w', lo: 0.25, hi: 0.5 },
  barDefaults: { lb: { barbell: 35 } },
  customEx: [{ id: 'c1', n: 'Landmine press', custom: true, eq: 'barbell', bp: 'chest', tg: '', desc: '' }],
  workouts: [
    lift('w1', '2026-12-01', 82.5, { bw: 81.4, vol: 412.5, entries: [{ id: '0025', topW: 82.5, sets: [set(82.5)] }] }),
    lift('w2', '2026-12-02', 35, { entries: [{ id: '0294', sets: [{ ...set(35), drops: [{ w: 22.5, r: 6 }] }] }] }),
    lift('w3', '2026-12-03', 40, { entries: [{ id: 'c1', sets: [set(40)] }] }),
    { id: 'w4', d: '2026-12-04', entries: [] }
  ],
  routines: [
    { id: 'r1', name: 'Push', ex: [{ id: '0025', weight: 80, inc: 2.5, subCfg: { '0294': { weight: 30 } } }] },
    { id: 'r2', name: 'Rest', ex: [] }
  ],
  bodyweight: [
    { d: '2026-12-01', w: 81.4, t: 10, ins: [{ id: 'a', d: '2026-12-01', at: '07:00', t: 10, w: 81.4 }] },
    {
      d: '2026-12-02',
      w: 81,
      t: 20,
      // What the scale measured is in kg, whatever unit the profile is in.
      ins: [{ id: 'b', d: '2026-12-02', at: '07:00', t: 20, w: 81, seen: { t: 20, kg: 81.05 }, body: { water: 47.5 } }]
    }
  ],
  measurements: [{ id: 'm1', d: '2026-12-01', waist: 84 }],
  exWeights: {
    '0025': { w: 82.5, d: '2026-12-01' },
    '0294': { w: 35, d: '2026-12-02' },
    c1: { w: 40, d: '2026-12-03' }
  },
  exUnit: { '0294': { unit: 'lb', _ts: 1 } },
  // The usual bar of c1 is 35 lb by barDefaults, so this one drops out in lb; the other stays.
  barWeights: { c1: 15.875, '0025': 15 },
  dayNotes: { '2026-12-02': { tag: 'sick', text: 'Flu', _ts: 2 } }
}
/** The whole document through core's conversion, as an app does it: its own exercises are known there. */
const inUnit = (S: Doc, to: Unit): Doc =>
  withCustom(S.customEx, () => convertStateUnit(structuredClone(S) as unknown as State, to) as unknown as Doc)
/** The document without when it was switched, and without the lists and maps that are empty. */
const plain = (S: Doc): Doc =>
  Object.fromEntries(
    Object.entries(S).filter(([k, v]) => k !== 'unitSet' && !(v && typeof v === 'object' && !Object.keys(v).length))
  )
const profile = async () => plain(await loadProfile(db))
const key = (r: { kind: string; id: string }) => r.kind + ':' + r.id
const weightOf = (S: Doc, id: string) => (S.workouts as Lift[]).find(w => w.id === id)?.entries[0]?.sets[0]?.w

const liftIn = (S: Doc, id: string): Doc => {
  const w = (S.workouts as Lift[]).find(x => x.id === id)
  assert.ok(w, id)
  return w
}

/** Every record as it is stored, all columns. */
async function stored(): Promise<Doc[]> {
  const out: Doc[] = []
  for (const kind of KINDS)
    for (const r of await db.$client<Doc[]>`select * from ${db.$client(TABLE_NAMES[kind])} order by id`)
      out.push({ kind, ...r })
  return out
}
async function storedLift(id: string): Promise<Doc> {
  const row = (await stored()).find(r => r.kind === 'workout' && r.id === id)
  assert.ok(row, id)
  return row
}
let n = 0
/** A change as a device sends it, over the version the server has now unless it says another. */
async function change(over: Pick<Change, 'kind' | 'id'> & Partial<Change>): Promise<Change> {
  const [row] = await db.$client<{ version: number }[]>`
    select version from ${db.$client(TABLE_NAMES[over.kind])} where id = ${over.id}`
  return { opId: `op-${++n}`, baseVersion: row?.version ?? 0, at: Date.now(), ...over }
}
const push = async (...changes: (Pick<Change, 'kind' | 'id'> & Partial<Change>)[]) =>
  applyChanges(db, await Promise.all(changes.map(change)))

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
  for (const kind of KINDS) await db.$client`truncate ${db.$client(TABLE_NAMES[kind])}`
  await importProfile(db, structuredClone(DOC))
})

void test('converted: the whole profile as convertStateUnit has it, every record in the new unit', async () => {
  const start = await currentCursor(db)
  const is = await switchUnit(db, 'lb', true)
  assert.deepEqual([is.unit, is.convert], ['lb', true])
  const S = await loadProfile(db)
  assert.deepEqual(plain(S), inUnit(DOC, 'lb'))
  assert.equal(weightOf(S, 'w1'), 182)
  assert.deepEqual(S.barWeights, { '0025': 33 })

  const { records, cursor } = await changesSince(db, start)
  // First that it was switched, then the records with other numbers now: each once, and no others.
  assert.deepEqual(records.slice(0, 2).map(key), ['setting:unit', 'setting:unitSet'])
  assert.equal(records[0]?.seq, is.seq)
  assert.equal(records[0]?.version, 2)
  assert.equal(cursor, await currentCursor(db))
  assert.equal(new Set(records.map(key)).size, records.length)
  const numbers = ['weigh_in:', 'map_entry:barWeights:', 'map_entry:exWeights:', 'setting:targetW', 'setting:rateGoal']
  for (const r of records.slice(2)) {
    // What is deleted stays as it was.
    assert.equal(r.unit, r.deleted ? 'kg' : 'lb', key(r))
    assert.ok(
      ['routine:r1', 'workout:w1', 'workout:w2', 'workout:w3', ...numbers].some(k => key(r).startsWith(k)),
      key(r)
    )
  }
  assert.deepEqual(records.filter(r => r.deleted).map(key), ['map_entry:barWeights:c1'])
})

void test('only the label: every number stays, and no record but the two settings is written', async () => {
  const start = await currentCursor(db)
  const is = await switchUnit(db, 'lb', false)
  assert.deepEqual([is.unit, is.convert], ['lb', false])
  assert.deepEqual(await profile(), { ...DOC, unit: 'lb' })
  assert.deepEqual((await changesSince(db, start)).records.map(key), ['setting:unit', 'setting:unitSet'])
  assert.deepEqual([...new Set((await stored()).map(r => r.unit))], ['lb'])
})

void test('converting is no edit: each record keeps the time of its last one', async () => {
  const at = Date.UTC(2026, 11, 5)
  await push({ kind: 'workout', id: 'w1', at, data: liftIn(DOC, 'w1'), unit: 'kg' })
  await switchUnit(db, 'lb', true)
  assert.equal(Number((await storedLift('w1')).edited_at), at)
  // An edit made on another device after that, before it heard of the switch, still wins; one from before loses.
  const w1 = liftIn(inUnit(DOC, 'lb'), 'w1')
  const [late] = await push({
    kind: 'workout',
    id: 'w1',
    baseVersion: 1,
    at: at + 1000,
    unit: 'lb',
    data: { ...w1, note: 'x' }
  })
  assert.equal(late?.status, 'ok')
  const [old] = await push({ kind: 'workout', id: 'w1', baseVersion: 1, at: at - 1000, unit: 'lb', data: w1 })
  assert.equal(old?.status, 'kept')
})

void test('there and back, ten times: no further from the start than the first time', async () => {
  const lb = inUnit(DOC, 'lb')
  const back = inUnit(lb, 'kg')
  for (let i = 0; i < 10; i++) {
    await switchUnit(db, 'lb', true)
    assert.deepEqual(await profile(), lb, `round ${i}`)
    await switchUnit(db, 'kg', true)
    assert.deepEqual(await profile(), back, `round ${i}`)
  }
  // Home again to the number, but for the exercise with a unit of its own, which the app has always kept to 0.0001.
  for (const id of ['w1', 'w3']) assert.equal(weightOf(back, id), weightOf(DOC, id))
  assert.ok(Math.abs(Number(weightOf(back, 'w2')) - 35) < 0.00011)
})

void test('asked twice, also with the other choice: the second changes nothing', async () => {
  const one = await switchUnit(db, 'lb', true)
  const was = await stored()
  assert.deepEqual(await switchUnit(db, 'lb', true), one)
  assert.deepEqual(await switchUnit(db, 'lb', false), one)
  assert.deepEqual(await unitSwitch(db), one)
  assert.deepEqual(await stored(), was)
  // Both at once
  const [a, b] = await Promise.all([switchUnit(db, 'kg', true), switchUnit(db, 'kg', true)])
  assert.deepEqual(a, b)
  assert.deepEqual(await profile(), inUnit(inUnit(DOC, 'lb'), 'kg'))
})

void test('a switch is later than the one before it, also when that came from a clock running ahead', async () => {
  const ahead = Date.now() + 3_600_000
  await push({ kind: 'setting', id: 'unitSet', at: ahead, data: { at: ahead, convert: true } })
  await switchUnit(db, 'lb', true)
  assert.deepEqual((await loadProfile(db)).unitSet, { at: ahead + 1, convert: true })
})

void test('a failure halfway leaves everything as it was', async () => {
  const was = await stored()
  await db.$client.unsafe(`
    create function gym.test_fail() returns trigger language plpgsql as $$ begin raise exception 'full'; end $$;
    create trigger test_fail before update on gym.workouts for each row when (new.id = 'w3') execute function gym.test_fail()`)
  try {
    await assert.rejects(switchUnit(db, 'lb', true), /full/)
    await assert.rejects(switchUnit(db, 'lb', false), /full/)
  } finally {
    await db.$client.unsafe('drop trigger test_fail on gym.workouts; drop function gym.test_fail()')
  }
  assert.deepEqual(await stored(), was)
  await switchUnit(db, 'lb', true)
  assert.deepEqual(await profile(), inUnit(DOC, 'lb'))
})

void test('a record that cannot be read stays as it is, and does not keep the rest from being converted', async () => {
  const broken = { id: 'w9', d: '2026-12-05', entries: 'none' }
  await db.$client`insert into gym.workouts (id, data, unit) values ('w9', ${JSON.stringify(broken)}, 'kg')`
  await switchUnit(db, 'lb', true)
  const row = await storedLift('w9')
  assert.deepEqual([row.data, row.unit], [broken, 'kg'])
  assert.equal(weightOf(await loadProfile(db), 'w1'), 182)
})

/* An assistant reads the document, adds to it and writes it over the revision it read (tokenData.put). */
for (const convert of [true, false])
  void test(`an assistant's write at the same moment as a switch (${convert ? 'converted' : 'only the label'}): written before it, or told to read again`, async () => {
    const seen = { before: 0, again: 0 }
    for (let i = 0; i < 24; i++) {
      const rev = await settledCursor(db)
      const S = await loadProfile(db)
      const from = S.unit as Unit
      const to: Unit = from === 'kg' ? 'lb' : 'kg'
      const id = `ai-${i}`
      const withLift = (P: Doc, w: number): Doc => ({
        ...P,
        workouts: [...(P.workouts as Doc[]), lift(id, '2026-12-06', w)]
      })
      const write = async () => {
        // One round the write is first, one round the switch, and one they start together.
        if (i % 3 === 1) await new Promise(r => setTimeout(r, 15))
        return writeDiff(db, S, withLift(S, 100), Date.now(), rev)
      }
      const flip = async () => {
        if (i % 3 === 2) await new Promise(r => setTimeout(r, 15))
        return switchUnit(db, to, convert)
      }
      const [wrote] = await Promise.allSettled([write(), flip()])
      const is = await loadProfile(db)
      assert.equal(is.unit, to)
      if (wrote.status === 'fulfilled') {
        seen.before++
        const alone = inUnit({ unit: from, workouts: [lift(id, '2026-12-06', 100)] }, to)
        assert.equal(weightOf(is, id), convert ? weightOf(alone, id) : 100)
      } else {
        seen.again++
        assert.ok(wrote.reason instanceof RevisionMoved)
        assert.equal(weightOf(is, id), undefined)
      }
      const units = (await stored()).filter(r => r.kind === 'workout' && r.id === id).map(r => r.unit)
      assert.ok(units.every(u => u === to))
    }
    assert.ok(seen.before > 0 && seen.again > 0, JSON.stringify(seen))
  })

/* An app of before this: it converts its own copy and pushes `unit`, `unitSet` and the records one by one. */
const oldSwitch = async (to: Unit, convert: boolean) => {
  const sent = await push(
    { kind: 'setting', id: 'unit', data: to },
    { kind: 'setting', id: 'unitSet', data: { at: Date.now(), convert } }
  )
  assert.deepEqual(
    sent.map(r => r.status),
    ['ok', 'ok']
  )
}
const kgAndLb = async () => new Set((await stored()).filter(r => r.kind === 'workout').map(r => r.unit))

void test('an old app that stopped halfway through its switch: the document is in one unit, for a token to read and write', async () => {
  await oldSwitch('lb', true)
  const lb = inUnit(DOC, 'lb')
  await push({ kind: 'workout', id: 'w1', at: 0, unit: 'lb', data: liftIn(lb, 'w1') })
  assert.deepEqual(await kgAndLb(), new Set(['kg', 'lb']))
  const S = await loadProfile(db)
  assert.deepEqual(plain(S), lb)
  // The token changes one that is still in kg: written in lb, and nothing else is touched.
  const after = structuredClone(S)
  liftIn(after, 'w3').note = 'mine'
  await writeDiff(db, S, after, Date.now(), await settledCursor(db))
  assert.deepEqual(plain(await loadProfile(db)), plain(after))
})

for (const convert of [true, false])
  void test(`an old app stopped halfway, then a switch back here (${convert ? 'converted' : 'only the label'}): nothing is converted twice`, async () => {
    await oldSwitch('lb', true)
    const lb = inUnit(DOC, 'lb')
    await push({ kind: 'workout', id: 'w1', at: 0, unit: 'lb', data: liftIn(lb, 'w1') })
    await switchUnit(db, 'kg', convert)
    const S = await profile()
    if (convert) {
      // What it had not converted yet never left kg.
      for (const id of ['w1', 'w2', 'w3']) assert.equal(weightOf(S, id), weightOf(DOC, id))
      assert.equal((S.routines as { ex: Doc[] }[])[0]?.ex[0]?.weight, 80)
    } else assert.deepEqual(S, { ...lb, unit: 'kg' })
    // The rest of what the old app had to send is in lb, and is refused.
    const rest = await push({ kind: 'workout', id: 'w3', at: 0, unit: 'lb', data: liftIn(lb, 'w3') })
    assert.deepEqual(
      rest.map(r => [r.status, r.status === 'invalid' && r.error]),
      [['invalid', OTHER_UNIT]]
    )
    assert.deepEqual(await profile(), S)
  })

void test('an old app that switched offline to the unit the server was put in meanwhile: converted once', async () => {
  const lb = inUnit(DOC, 'lb')
  const w1 = await storedLift('w1')
  await switchUnit(db, 'lb', true)
  const was = await profile()
  // Its own switch, and its own conversion over the version from before: the numbers are the same ones.
  await oldSwitch('lb', true)
  await push({
    kind: 'workout',
    id: 'w1',
    at: 0,
    baseVersion: w1.version as number,
    unit: 'lb',
    data: liftIn(lb, 'w1')
  })
  assert.deepEqual(await profile(), was)
  assert.deepEqual(was, lb)
})

void test('an old app that made the same switch by itself, only the label: the numbers here were converted, and that is what counts', async () => {
  await switchUnit(db, 'lb', true)
  await push(
    { kind: 'setting', id: 'unit', data: 'lb' },
    { kind: 'setting', id: 'unitSet', data: { at: Date.now() + 5, convert: false } }
  )
  // The device that got no answer asks again, and one that was away pulls: both hear that numbers were converted.
  assert.equal((await switchUnit(db, 'lb', true)).convert, true)
  assert.equal(((await loadProfile(db)).unitSet as { convert: boolean }).convert, true)
  assert.deepEqual(await profile(), inUnit(DOC, 'lb'))
  // The other way round: only the label here, and the old app sends its numbers converted.
  await switchUnit(db, 'kg', false)
  await oldSwitch('kg', true)
  assert.equal((await unitSwitch(db)).convert, true)
  // A switch that is one says for itself how it was made.
  await oldSwitch('lb', false)
  assert.equal((await unitSwitch(db)).convert, false)
})

void test('while an old app is halfway, a token writes what it changed and nothing else', async () => {
  await oldSwitch('lb', true)
  const was = await stored()
  const S = await loadProfile(db)
  const after = structuredClone(S)
  // The number that the record holds in kg, meant in lb now.
  liftIn(after, 'w3').entries = [{ id: 'c1', sets: [set(40)] }]
  assert.equal(weightOf(S, 'w3'), 88)
  const { written } = await writeDiff(db, S, after, Date.now(), await settledCursor(db))
  assert.equal(written, 1)
  assert.equal(weightOf(await loadProfile(db), 'w3'), 40)
  const others = (rows: Doc[]) => rows.filter(r => r.id !== 'w3')
  assert.deepEqual(others(await stored()), others(was))
  // Put in another place, it keeps its number and its unit.
  const again = await loadProfile(db)
  const turned = { ...again, workouts: (again.workouts as Doc[]).toReversed() }
  await writeDiff(db, again, turned, Date.now(), await settledCursor(db))
  assert.deepEqual(plain(await loadProfile(db)), plain(turned))
  assert.equal((await storedLift('w1')).unit, 'kg')
})

void test('an old app that has not heard of the switch: its edit in the old unit is refused until it converts it', async () => {
  await switchUnit(db, 'lb', true)
  const cur = await storedLift('w1')
  const kg = lift('w1', '2026-12-01', 90)
  const edit = {
    opId: 'late-1',
    kind: 'workout' as const,
    id: 'w1',
    baseVersion: (cur.version as number) - 1,
    at: Date.now()
  }
  const [no] = await applyChanges(db, [{ ...edit, unit: 'kg', data: kg }])
  assert.deepEqual(no, { opId: 'late-1', status: 'invalid', error: OTHER_UNIT })
  // The same change again under its own name, with its numbers brought over.
  const [ok] = await applyChanges(db, [
    { ...edit, unit: 'lb', data: { ...kg, entries: [{ id: '0025', sets: [set(198.5)] }] } }
  ])
  assert.equal(ok?.status, 'ok')
  assert.equal(weightOf(await loadProfile(db), 'w1'), 198.5)
})
