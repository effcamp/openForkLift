// Weigh-ins and measurements given an id that never changes (weigh-in-ids.ts, #502), on databases as a version up to v0.71
// left them, made up here: every reading from before is held against what is there after. Needs Docker.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readingsOf } from '@forklift/core/weigh-ins'
import type { Reading, WeighInDay } from '@forklift/core/weigh-ins'
import { startPostgres } from '@forklift/test-postgres'
import {
  bodyFatDays,
  changesSince,
  currentCursor,
  exchange,
  importProfile,
  loadProfile,
  migrate,
  noteStart,
  openDb,
  serverStart,
  weightsKg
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

type Doc = Record<string, unknown>
interface Old {
  id: string
  data: (Doc & { d?: string }) | null
  at?: number | null
  gone?: boolean
  unit?: string
}
/** The database as it was before: these days, each one record. */
async function old({
  weighIns = [],
  measurements = [],
  settings = {}
}: {
  weighIns?: Old[]
  measurements?: Old[]
  settings?: Doc
}) {
  await db.$client.unsafe(`truncate gym.weigh_ins, gym.measurements, gym.settings, gym.map_entries, core.record_moves,
    core.server_starts`)
  await importProfile(db, { unit: 'kg', ...settings })
  for (const [table, rows] of [
    ['gym.weigh_ins', weighIns],
    ['gym.measurements', measurements]
  ] as const)
    for (const [ord, { id, data, at = 1000, gone = false, unit = 'kg' }] of rows.entries())
      await db.$client`insert into ${db.$client(table)} ${db.$client({
        id,
        ord,
        unit,
        edited_at: at,
        data: data && JSON.stringify(data),
        date: data?.d ?? id.slice(0, 10),
        deleted_at: gone ? new Date(5000).toISOString() : null
      })}`
  await noteStart(db)
}
const table = async (name: 'weigh_ins' | 'measurements') =>
  (await db.$client`select * from gym.${db.$client(name)} order by id`).map(r => ({
    id: r.id as string,
    data: r.data as Doc | null,
    at: r.edited_at === null ? null : Number(r.edited_at),
    gone: !!r.deleted_at,
    seq: Number(r.seq),
    ord: r.ord as number | null,
    unit: r.unit as string,
    date: r.date as unknown,
    weight: r.weight as number | null
  }))
const live = async () => (await table('weigh_ins')).filter(r => !r.gone)
const ins = (...rs: Doc[]) => rs.map(r => ({ at: '07:00', t: 1, ...r }))

test('nothing there: nothing is done, and no start is noted', async () => {
  await old({})
  const starts = async () => (await db.$client`select id from core.server_starts`).length
  const [n, cursor] = [await starts(), await currentCursor(db)]
  await migrate(db)
  assert.deepEqual([await starts(), await currentCursor(db)], [n, cursor])
})

test('one, several and none a day: each reading is a record, with the time its day was edited', async () => {
  await old({
    weighIns: [
      { id: '2026-01-01|10', at: 10, data: { d: '2026-01-01', w: 80, t: 10 } },
      {
        id: '2026-01-02|30',
        at: 30,
        data: {
          d: '2026-01-02',
          w: 81,
          t: 30,
          ins: ins({ id: 'a', w: 81, t: 20 }, { id: 'h1', at: '21:00', w: 82.5, t: 30, src: 'health', sid: 's' }),
          gone: { x: 25 }
        }
      },
      { id: '2026-01-03', at: null, data: { d: '2026-01-03', w: 79 } }
    ]
  })
  await migrate(db)
  const rows = await table('weigh_ins')
  assert.deepEqual(
    rows.filter(r => !r.gone).map(({ id, data, at, ord, weight }) => ({ id, data, at, ord, weight })),
    [
      {
        id: '2026-01-01.0',
        at: 10,
        ord: null,
        weight: 80,
        data: { id: '2026-01-01.0', d: '2026-01-01', w: 80, t: 10 }
      },
      {
        id: '2026-01-02.a',
        at: 30,
        ord: null,
        weight: 81,
        data: { id: '2026-01-02.a', d: '2026-01-02', at: '07:00', w: 81, t: 20 }
      },
      {
        id: '2026-01-02.h1',
        at: 30,
        ord: null,
        weight: 82.5,
        data: { id: '2026-01-02.h1', d: '2026-01-02', at: '21:00', w: 82.5, t: 30, src: 'health', sid: 's' }
      },
      { id: '2026-01-03.0', at: null, ord: null, weight: 79, data: { id: '2026-01-03.0', d: '2026-01-03', w: 79 } }
    ]
  )
  assert.deepEqual(
    rows.filter(r => r.gone).map(r => [r.id, r.at]),
    [['2026-01-02.x', 30]]
  )
})

test('the same reading twice is one; what may be another weigh-in stays', async () => {
  await old({
    weighIns: [
      // Two devices each edited the day: "a" was corrected on the second, "b" and "c" are of one each.
      {
        id: '2026-02-01|20',
        at: 20,
        data: {
          d: '2026-02-01',
          w: 80,
          t: 20,
          ins: ins({ id: 'a', w: 80, t: 5 }, { id: 'b', w: 81, at: '09:00', t: 20 })
        }
      },
      {
        id: '2026-02-01|30',
        at: 30,
        data: {
          d: '2026-02-01',
          w: 80.4,
          t: 30,
          ins: ins({ id: 'a', w: 80.4, t: 30 }, { id: 'c', w: 82, at: '10:00', t: 7 })
        }
      },
      // From before a day had readings: other weights, so nothing says they are one.
      { id: '2026-02-02|1', at: 1, data: { d: '2026-02-02', w: 70, t: 1 } },
      { id: '2026-02-02|2', at: 2, data: { d: '2026-02-02', w: 71, t: 2 } },
      // The same moment and weight: one, and the copy that says its time.
      { id: '2026-02-03|9', at: 9, data: { d: '2026-02-03', w: 72, t: 9 } },
      {
        id: '2026-02-03|50',
        at: 50,
        data: {
          d: '2026-02-03',
          w: 72,
          t: 50,
          ins: ins({ id: '0', w: 72, t: 9 }, { id: 'n', w: 73, at: '20:00', t: 50 })
        }
      },
      // One moment and two weights, and an id of one day that is there on another.
      { id: '2026-02-04|1', at: 1, data: { d: '2026-02-04', w: 74, t: 1 } },
      { id: '2026-02-04|1#2', at: 1, data: { d: '2026-02-04', w: 75, t: 1 } },
      { id: '2026-02-05|1', at: 1, data: { d: '2026-02-05', w: 76, t: 1, ins: ins({ id: 'a', w: 76 }) } }
    ]
  })
  await migrate(db)
  assert.deepEqual(
    (await live()).map(r => [r.id, r.weight, r.at, r.data?.at]),
    [
      ['2026-02-01.a', 80.4, 30, '07:00'],
      ['2026-02-01.b', 81, 20, '09:00'],
      ['2026-02-01.c', 82, 30, '10:00'],
      ['2026-02-02.0-1', 70, 1, undefined],
      ['2026-02-02.0-2', 71, 2, undefined],
      ['2026-02-03.0', 72, 50, '07:00'],
      ['2026-02-03.n', 73, 50, '20:00'],
      ['2026-02-04.0-1', 74, 1, undefined],
      ['2026-02-04.0-1#2', 75, 1, undefined],
      ['2026-02-05.a', 76, 1, '07:00']
    ]
  )
  for (const r of await live()) assert.equal(r.data?.id, r.id)
})

test('what was deleted stays so by its reading, and the old record of an edited day is no deletion', async () => {
  await old({
    weighIns: [
      { id: '2026-03-01|1', at: 90, gone: true, data: { d: '2026-03-01', w: 80, t: 1, ins: ins({ id: 'a', w: 80 }) } },
      { id: '2026-03-01|95', at: 95, data: { d: '2026-03-01', w: 80.5, t: 95, ins: ins({ id: 'a', w: 80.5, t: 95 }) } },
      { id: '2026-03-02|1', at: 40, gone: true, data: { d: '2026-03-02', w: 81, t: 1, ins: ins({ id: 'b', w: 81 }) } },
      {
        id: '2026-03-02|2',
        at: 60,
        gone: true,
        data: { d: '2026-03-02', w: 81, t: 2, ins: ins({ id: 'b', w: 81 }, { id: 'c', w: 82 }), gone: { z: 1 } }
      },
      { id: '2026-03-03|1', at: 70, gone: true, data: null }
    ]
  })
  await migrate(db)
  assert.deepEqual(
    (await table('weigh_ins')).map(r => [r.id, r.gone, r.at]),
    [
      ['2026-03-01.a', false, 95],
      ['2026-03-02.b', true, 60],
      ['2026-03-02.c', true, 60],
      ['2026-03-02.z', true, 60]
    ]
  )
})

test('a day that says a weight and no reading, or lost its day, is a weigh-in; what was there before is kept', async () => {
  await old({
    weighIns: [
      { id: '2026-03-10|5', data: { d: '2026-03-10', w: 80, t: 5, ins: [] } },
      { id: '2026-03-11|5', data: { d: '2026-03-11', w: 81, t: 5, ins: [null] } },
      { id: '2026-03-12|5', data: { w: 82, t: 5 } },
      { id: '2026-03-13|5', data: { d: '2026-03-13', w: null, t: 5, ins: [], gone: { a: 5 } } }
    ]
  })
  await migrate(db)
  assert.deepEqual(
    (await live()).map(r => [r.id, r.weight, r.data?.d]),
    [
      ['2026-03-10.0', 80, '2026-03-10'],
      ['2026-03-11.0', 81, '2026-03-11'],
      ['2026-03-12.0', 82, '2026-03-12']
    ]
  )
  const [kept] = await db.$client<{ n: number; first: string }[]>`
    select jsonb_array_length(was -> 'weighIns') as n, was -> 'weighIns' -> 0 ->> 'id' as first from core.record_moves`
  assert.deepEqual({ ...kept }, { n: 4, first: '2026-03-10|5' })
})

test('a deletion noted in one of two copies of a day counts for both, unless the reading was edited since', async () => {
  const [a, b] = [
    { id: 'a', w: 80 },
    { id: 'b', w: 81, at: '09:00', t: 2 }
  ]
  await old({
    weighIns: [
      { id: '2026-03-20|50', at: 50, data: { d: '2026-03-20', w: 80, t: 50, ins: ins(a), gone: { b: 50 } } },
      { id: '2026-03-20|40', at: 40, data: { d: '2026-03-20', w: 80, t: 40, ins: ins(a, b) } },
      { id: '2026-03-21|50', at: 50, data: { d: '2026-03-21', w: 80, t: 50, ins: ins(a), gone: { b: 50 } } },
      { id: '2026-03-21|60', at: 60, data: { d: '2026-03-21', w: 80, t: 60, ins: ins(a, { ...b, w: 79, t: 60 }) } }
    ]
  })
  await migrate(db)
  assert.deepEqual(
    (await table('weigh_ins')).map(r => [r.id, r.gone]),
    [
      ['2026-03-20.a', false],
      ['2026-03-20.b', true],
      ['2026-03-21.a', false],
      ['2026-03-21.b', false]
    ]
  )
})

test('a device that knew one of two plain days alone hears that this one has another name now', async () => {
  await old({
    weighIns: [
      { id: '2026-03-25|5', at: 5, data: { d: '2026-03-25', w: 80, t: 5 } },
      { id: '2026-03-25|9', at: 9, data: { d: '2026-03-25', w: 81, t: 9 } }
    ]
  })
  await migrate(db)
  assert.deepEqual(
    (await table('weigh_ins')).map(r => [r.id, r.gone, r.at]),
    [
      ['2026-03-25.0', true, 9],
      ['2026-03-25.0-5', false, 5],
      ['2026-03-25.0-9', false, 9]
    ]
  )
})

test('a day that was deleted whole is noted, so that no app brings back what was weighed on it before', async () => {
  await old({
    weighIns: [
      { id: '2026-03-28|1', at: 40, gone: true, data: { d: '2026-03-28', w: 80, t: 1 } },
      { id: '2026-03-28|2', at: 60, gone: true, data: { d: '2026-03-28', w: 80, t: 2 } },
      { id: '2026-03-29|1', at: 40, gone: true, data: { d: '2026-03-29', w: 80, t: 1 } },
      { id: '2026-03-29|2', at: 60, data: { d: '2026-03-29', w: 80, t: 2 } }
    ]
  })
  await migrate(db)
  assert.deepEqual((await loadProfile(db)).weighInsGone, { '2026-03-28': { _ts: 60 } })
})

test('an edit of an app that knew no readings is a correction of the one its day showed', async () => {
  const day = {
    d: '2026-03-05',
    w: 90,
    t: 50,
    ins: ins({ id: 'a', w: 80, t: 5 }, { id: 'b', w: 82, at: '20:00', t: 6 })
  }
  for (const [bwDaily, id] of [
    ['first', 'a'],
    ['last', 'b']
  ] as const) {
    await old({ settings: { bwDaily }, weighIns: [{ id: '2026-03-05|50', at: 50, data: day }] })
    await migrate(db)
    assert.equal((await live()).find(r => r.id === '2026-03-05.' + id)?.weight, 90)
    assert.equal((await weightsKg(db, '2026-03-05', '2026-03-05'))[0]?.weightKg, 90)
  }
})

test('measurements keep their name and say it; one that is there twice is one', async () => {
  await old({
    measurements: [
      { id: '2026-04-01|1', at: 1, data: { d: '2026-04-01', t: 1, waist: 84, other: [{ id: 'q', value: 1 }] } },
      { id: '2026-04-01|2', at: 2, data: { d: '2026-04-01', t: 2, waist: 84, other: [{ id: 'q', value: 1 }] } },
      { id: '2026-04-02|1', at: 1, data: { d: '2026-04-02', t: 1, waist: 84 } },
      { id: '2026-04-02|2', at: 2, data: { d: '2026-04-02', t: 2, hips: 99 } },
      { id: '2026-04-03|1', at: 7, gone: true, data: { d: '2026-04-03', t: 1, hips: 99 } }
    ]
  })
  await migrate(db)
  const rows = await table('measurements')
  assert.deepEqual(
    rows.map(r => [r.id, r.gone]),
    [
      ['2026-04-01|1', true],
      ['2026-04-01|2', false],
      ['2026-04-02|1', false],
      ['2026-04-02|2', false],
      ['2026-04-03|1', true]
    ]
  )
  for (const r of rows.filter(x => !x.gone)) assert.equal(r.data?.id, r.id)
})

// ------------------------------------------------------------------ at random

function randomness(seed: number) {
  let x = seed
  return (n: number) => {
    x = (Math.imul(x, 1103515245) + 12345) >>> 0
    return (x >>> 8) % n
  }
}
const clock = (n: number) => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`

/** A year of days: none, one or more readings, days left by two devices, deleted, and from before there were readings. */
function year(seed: number, unit: string): Old[] {
  const rnd = randomness(seed)
  const rows = new Map<string, Old>()
  for (let n = 0; n < 365; n++) {
    const d = new Date(Date.UTC(2025, 0, 1 + n)).toISOString().slice(0, 10)
    const w = () => (unit === 'lb' ? 170 : 78) + rnd(60) / 10
    const read = (id: string) => ({
      id,
      at: rnd(6) ? clock(rnd(1440)) : null,
      w: w(),
      t: 1000 + rnd(9000),
      ...(rnd(3) ? {} : { src: 'health', sid: 's' + id + n })
    })
    const all = Array.from({ length: rnd(4) }, (_, i) => read('kmh'.charAt(i) + rnd(3)))
    for (let copy = 0; copy < (rnd(8) ? 1 : 2); copy++) {
      // Deleted from this copy; the other one may have it still, or edited since.
      const gone = rnd(4) ? null : rnd(2) ? 'g' + rnd(3) : (all.at(-1)?.id ?? 'g0')
      const mine = all
        .filter(r => r.id !== gone && (copy === 0 || rnd(2)))
        .map(r => (copy && rnd(2) ? { ...r, w: w(), t: r.t + 1 + rnd(5) } : r))
      const own = [...mine, ...(copy && rnd(2) ? [read('z')] : [])]
      const t = Math.max(1, ...own.map(r => r.t))
      const bare = !own.length || !rnd(5)
      if (!own.length && !bare) continue
      if (bare && !rnd(3)) continue
      const data = bare
        ? { d, w: w(), t: 1000 + rnd(9000) }
        : { d, w: 0, t, ins: own, ...(gone ? { gone: { [gone]: 5000 + rnd(5000) } } : {}) }
      if (!bare) data.w = value(own)
      rows.set(`${d}|${data.t}`, {
        id: `${d}|${data.t}`,
        data,
        at: rnd(9) ? 20_000 + rnd(9000) : null,
        gone: !rnd(7),
        unit
      })
    }
  }
  return [...rows.values()]
}
const value = (rs: { at: string | null; t: number; w: number }[]) =>
  [...rs].sort((a, b) => ((a.at ?? '') < (b.at ?? '') ? -1 : (a.at ?? '') > (b.at ?? '') ? 1 : a.t - b.t))[0]?.w ?? 0

/** The readings of a day as v0.71 read them, by the id they have within it, written here a second time. */
function readBefore(day: Doc): { rid: string; w: number; at: unknown; t: number; src: unknown }[] {
  if (!Array.isArray(day.ins)) return [{ rid: '0', w: Number(day.w), at: undefined, t: Number(day.t), src: day.src }]
  return (day.ins as Doc[]).map(r => ({ rid: String(r.id), w: Number(r.w), at: r.at, t: Number(r.t), src: r.src }))
}

test('a year of days, eight times, in kg and lb: no reading is lost, none is new, and each day shows what it did', async () => {
  for (let seed = 1; seed <= 8; seed++) {
    const unit = seed % 2 ? 'kg' : 'lb'
    const days = year(seed, unit)
    await old({ settings: { unit }, weighIns: days })
    await migrate(db)
    const now = (await live()).map(r => ({ ...(r.data as unknown as Reading), row: r }))
    const byDay = Map.groupBy(now, r => r.d)
    const liveDays = Map.groupBy(
      days.filter(r => !r.gone),
      r => String(r.data?.d)
    )
    let [n, expected] = [0, 0]
    for (const [d, rows] of liveDays) {
      const goneAt = (rid: string) =>
        Math.max(0, ...rows.map(r => Number((r.data?.gone as Record<string, number> | undefined)?.[rid] ?? 0)))
      const was = rows
        .flatMap(r => readBefore(r.data as Doc).map(x => ({ ...x, row: r })))
        .filter(x => x.t > goneAt(x.rid))
      const is = byDay.get(d) ?? []
      // Each reading from before is there with what it said, or as its other copy, edited later, says.
      for (const r of was) {
        const twin = r.rid === '0' ? r : was.filter(x => x.rid === r.rid).sort((a, b) => b.t - a.t)[0]
        const hit = is.find(x => x.w === twin?.w && x.t === twin.t && x.at === twin.at && x.src === twin.src)
        assert.ok(hit, `seed ${seed}, ${d}: ${r.rid} is there`)
        assert.equal(hit.row.unit, unit)
      }
      n += is.length
      expected += new Set(was.map(r => (r.rid === '0' ? `0 ${r.t} ${r.w}` : r.rid))).size
      if (rows.length === 1)
        assert.equal(readingsOf({ d, ins: is })[0]?.w, Number(rows[0]?.data?.w), `seed ${seed}, ${d}`)
    }
    assert.equal(n, expected, `seed ${seed}: none that was not there`)
    assert.equal(now.length, n, `seed ${seed}: nor on another day`)

    // The document an app and an assistant read, and what food reads of it.
    const S = (await loadProfile(db)) as { bodyweight: WeighInDay[] }
    assert.equal(
      S.bodyweight.reduce((sum, b) => sum + (b.ins?.length ?? 0), 0),
      n
    )
    const food = new Map((await weightsKg(db, '2025-01-01', '2025-12-31')).map(x => [x.date, x.weightKg]))
    assert.equal(food.size, S.bodyweight.length)
    for (const b of S.bodyweight) {
      const kg = unit === 'lb' ? Math.round((Number(b.w) / 2.2046226218) * 100) / 100 : b.w
      if (liveDays.get(b.d)?.length === 1) assert.equal(food.get(b.d), kg, `seed ${seed}, ${b.d}`)
    }
    // Once more: nothing.
    const [rows, cursor] = [await table('weigh_ins'), await currentCursor(db)]
    await migrate(db)
    assert.deepEqual(await table('weigh_ins'), rows)
    assert.equal(await currentCursor(db), cursor)
  }
})

test('every device hears of it, an edit from before wins or loses as it did, and a backup from before is noticed', async () => {
  await old({ weighIns: [{ id: '2026-05-01|1', at: 500, data: { d: '2026-05-01', w: 80, t: 1 } }] })
  const { start } = await serverStart(db)
  const heard = { start: start ?? '', read: await currentCursor(db) }
  await migrate(db)
  await noteStart(db)
  assert.equal((await serverStart(db, heard)).putBackTo, null, 'no restore')
  assert.deepEqual(
    (await changesSince(db, heard.read)).records.map(r => r.id),
    ['2026-05-01.0']
  )
  const send = (at: number, w: number) => {
    const id = '2026-05-01.0'
    return exchange(db, {
      unit: 'kg',
      since: heard.read,
      heard,
      edits: [{ kind: 'weigh_in', id, at, data: { id, d: '2026-05-01', w } }]
    })
  }
  assert.equal((await send(400, 70)).written, 0)
  assert.equal((await send(600, 82)).written, 1)
  // A day as it was before is not taken for a reading.
  const late = await exchange(db, {
    unit: 'kg',
    since: 0,
    edits: [{ kind: 'weigh_in', id: '2026-05-01|9', at: 700, data: { d: '2026-05-01', w: 60, t: 9 } }]
  })
  assert.equal(late.refused.length, 1)
  // Put back to a backup from before: it is done again there, and a device knows how far that server went.
  const read = await currentCursor(db)
  const then = { start: (await serverStart(db)).start ?? '', read }
  await old({ weighIns: [{ id: '2026-05-01|1', at: 500, data: { d: '2026-05-01', w: 80, t: 1 } }] })
  await db.$client`delete from core.server_starts`
  await migrate(db)
  await noteStart(db)
  assert.notEqual((await serverStart(db, then)).putBackTo, null)
  assert.deepEqual(
    (await live()).map(r => r.id),
    ['2026-05-01.0']
  )
  assert.deepEqual(await bodyFatDays(db, '2026-01-01', '2026-12-31'), [])
})
