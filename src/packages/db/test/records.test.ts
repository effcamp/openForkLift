// The profile document as records and back (src/records.ts): pure, no database.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dataIn } from '../units.ts'
import { withDayEdits } from '../sync.ts'
import { SYNCED } from '@forklift/core/synced'
import { splitProfile, joinProfile, liftColumns, patchProfile, placeList } from '../records.ts'
import { SAMPLE } from './sample.ts'

test('split: one record per list item, map key and setting; the running workout stays on the device', () => {
  const recs = splitProfile(SAMPLE)
  const ids = (k: string) => recs.filter(r => r.kind === k).map(r => r.id)
  assert.deepEqual(ids('workout'), ['w1', 'w2'])
  assert.deepEqual(ids('routine'), ['r2', 'r1'])
  assert.deepEqual(ids('weigh_in'), ['a', 'b', 'c'])
  assert.deepEqual(ids('day_note'), ['2026-12-02'])
  assert.deepEqual(ids('map_entry'), ['exWeights:bench', 'plates:kg'])
  assert.ok(ids('setting').includes('reminder'))
  assert.ok(!recs.some(r => r.id === 'active' || r.id === '_rev'))
})

test('a record with a value that is no number does not keep the others from being read', () => {
  const none = JSON.parse('{"toString":1}') as object
  const rec = (kind: 'weigh_in' | 'measurement', id: string, data: object) => ({ kind, id, ord: null, data })
  const S = joinProfile([
    rec('weigh_in', 'a', { id: 'a', d: '2026-12-01', w: none, t: none }),
    rec('weigh_in', 'b', { id: 'b', d: '2026-12-01', w: 80, t: 5 }),
    rec('measurement', 'm', { id: 'm', d: '2026-12-01', t: none }),
    rec('measurement', 'n', { id: 'n', d: '2026-12-01', t: 5 })
  ])
  assert.deepEqual(
    [(S.bodyweight as { w: number }[]).map(x => x.w), (S.measurements as { id: string }[]).map(x => x.id)],
    [[80], ['m', 'n']]
  )
  const after = { ...S, bodyweight: [{ d: '2026-12-01', w: none }] }
  assert.equal(withDayEdits(S, after, 9), after)
})

test('a duplicate id in a list keeps both items', () => {
  const recs = splitProfile({
    routines: [
      { id: 'r', name: 'a' },
      { id: 'r', name: 'b' }
    ]
  })
  assert.deepEqual(
    recs.map(r => r.id),
    ['r', 'r#2']
  )
  assert.deepEqual((joinProfile(recs).routines as unknown[]).length, 2)
})

test('join puts the document back as it was, lists in their order', () => {
  const { active: _a, _rev: _r, ...want } = SAMPLE
  const back = joinProfile(splitProfile(SAMPLE).reverse())
  assert.deepEqual(back, {
    ...want,
    // every list and map kind is there, empty when it had nothing
    exAliases: {},
    exShownName: {},
    barWeights: {},
    balanceOverrides: {},
    loadKind: {},
    plateUse: {},
    liftKind: {},
    dbLoad: {},
    dumbbells: {},
    stackWeights: {},
    exUnit: {},
    dayPhotos: {},
    exMerged: {},
    exHidden: {},
    exHideRules: {},
    exGym: {},
    sessionTargets: {},
    exMedia: {},
    recoverySessions: {},
    gymNotes: {},
    journalFolders: {},
    activities: {},
    bodyComp: {},
    weighInsGone: {},
    measureRounds: {},
    measureSpots: {},
    planSince: {},
    dailyFormOn: {},
    nightHours: {}
  })
})

test('the guided rounds of measurements are a record a day, and come back whole', () => {
  const measureRounds = {
    '2026-11-26': { _ts: 5, picked: ['waist'], spots: { waist: { tries: [84.2] } } },
    '2026-12-24': {
      _ts: 9,
      picked: ['neck', 'waist', 'other:upperArmFlexedLeft'],
      spots: {
        neck: { skipped: true },
        waist: { tries: [84, 85.4, 84.4] },
        'other:upperArmFlexedLeft': { tries: [36.6, 36.8] }
      }
    }
  }
  const recs = splitProfile({ ...SAMPLE, measureRounds })
  assert.deepEqual(
    recs.filter(r => r.id.startsWith('measureRounds:')).map(r => [r.kind, r.id]),
    [
      ['map_entry', 'measureRounds:2026-11-26'],
      ['map_entry', 'measureRounds:2026-12-24']
    ]
  )
  assert.deepEqual(joinProfile(recs.reverse()).measureRounds, measureRounds)
})

test('where the tape was is a record a spot, and an app that does not know them keeps them', () => {
  const measureSpots = {
    thighLeft: {
      m: { kind: 'image', hash: 'a'.repeat(64), mime: 'image/webp' },
      note: '15 cm above the kneecap',
      _ts: 5
    },
    'other:upperArmFlexedLeft': { note: 'Where the sleeve ends', _ts: 6 }
  }
  const recs = splitProfile({ ...SAMPLE, measureSpots })
  const mine = recs.filter(r => r.id.startsWith('measureSpots:'))
  assert.deepEqual(
    mine.map(r => [r.kind, r.id]),
    [
      ['map_entry', 'measureSpots:thighLeft'],
      ['map_entry', 'measureSpots:other:upperArmFlexedLeft']
    ]
  )
  assert.deepEqual(joinProfile(recs.reverse()).measureSpots, measureSpots)
  // To a version without the line in synced.ts it is a map like this one: read, and noted again as the same records.
  const { measureSpots: declaration } = SYNCED
  try {
    delete SYNCED.measureSpots
    const old = joinProfile(recs)
    assert.deepEqual(old.measureSpots, measureSpots)
    const again = splitProfile(old, new Set(['measureSpots'])).filter(r => r.id.startsWith('measureSpots'))
    assert.deepEqual(again.map(r => r.id).sort(), mine.map(r => r.id).sort())
  } finally {
    if (declaration) SYNCED.measureSpots = declaration
  }
})

test("lifted columns: a workout's day and exercises, a weigh-in's day and weight", () => {
  assert.deepEqual(liftColumns('workout', 'w1', SAMPLE.workouts[0]), {
    date: '2026-12-01',
    exerciseIds: ['bench', 'row']
  })
  assert.deepEqual(liftColumns('weigh_in', 'x', { d: '2026-12-01', w: 81.4 }), { date: '2026-12-01', weight: 81.4 })
  assert.deepEqual(liftColumns('day_note', '2026-12-02', { tag: 'sick' }), { date: '2026-12-02', tag: 'sick' })
  assert.deepEqual(liftColumns('map_entry', 'plates:kg', {}), { map: 'plates', key: 'kg' })
  assert.deepEqual(liftColumns('workout', 'w', { d: 'not a day' }), { date: null, exerciseIds: [] })
})

test('the bookkeeping of the old document sync is no record', () => {
  const recs = splitProfile({
    ...SAMPLE,
    deleted: { workouts: { w9: 1 } },
    edited: {},
    undone: {},
    resetAt: 5,
    resetIds: {},
    _ts: 9,
    _wid: 'x'
  })
  assert.deepEqual(
    recs.filter(r => r.kind === 'setting' && /^(_|deleted|edited|undone|reset)/.test(r.id)),
    []
  )
})

test('patch: records written and deleted in place, the rest of the document as it was', () => {
  const S = { ...SAMPLE, deleted: { x: 1 } }
  const next = patchProfile(S, [
    { kind: 'setting', id: 'unit', data: 'lb' },
    { kind: 'setting', id: 'theme', deleted: true },
    { kind: 'workout', id: 'w1', data: { id: 'w1', d: '2026-12-01', entries: [] } },
    { kind: 'routine', id: 'r2', deleted: true },
    { kind: 'map_entry', id: 'exWeights:row', data: { w: 60 } },
    { kind: 'day_note', id: '2026-12-02', deleted: true }
  ])
  assert.equal(next.unit, 'lb')
  assert.ok(!('theme' in next))
  assert.deepEqual(
    (next.workouts as { id: string; entries: unknown[] }[]).map(w => [w.id, w.entries.length]),
    [
      ['w1', 0],
      ['w2', 0]
    ]
  )
  assert.deepEqual(next.routines, [{ id: 'r1', name: 'Push' }])
  assert.deepEqual(next.exWeights, { bench: { w: 80 }, row: { w: 60 } })
  assert.deepEqual(next.dayNotes, {})
  assert.deepEqual(next.active, { id: 'running' })
  assert.deepEqual(next.deleted, { x: 1 })
  assert.equal(next._rev, 41)
  assert.deepEqual(SAMPLE.exWeights, { bench: { w: 80 } }, 'the document patched is a copy')
})

test('patch: a new or moved list item goes by its place, before the first item placed after it', () => {
  const S = { workouts: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] }
  const ords: Record<string, number> = { a: -1, b: 0, c: 4 }
  const order = (patches: Parameters<typeof patchProfile>[1]) =>
    (patchProfile(S, patches, (_k, id) => ords[id]).workouts as { id: string }[]).map(w => w.id).join('')
  assert.equal(order([{ kind: 'workout', id: 'x', ord: 2, data: { id: 'x' } }]), 'abxc')
  assert.equal(order([{ kind: 'workout', id: 'x', ord: -3, data: { id: 'x' } }]), 'xabc')
  assert.equal(order([{ kind: 'workout', id: 'x', ord: null, data: { id: 'x' } }]), 'abcx')
  assert.equal(order([{ kind: 'workout', id: 'a', ord: 5, data: { id: 'a' } }]), 'bca')
  assert.equal(order([{ kind: 'workout', id: 'c', data: { id: 'c', name: 'kept' } }]), 'abc', 'no ord: it stays')
})

test('placeList: items keep their places while they run in order; the rest go between their neighbours', () => {
  const at = (m: Record<string, number>) => (id: string) => m[id]
  assert.deepEqual([...placeList(['a', 'b', 'c'], at({ a: 0, b: 1, c: 2 }))], [])
  assert.deepEqual([...placeList(['x', 'a', 'b'], at({ a: 0, b: 1 }))], [['x', -1]])
  assert.deepEqual([...placeList(['a', 'x', 'b'], at({ a: 0, b: 1 }))], [['x', 0.5]])
  assert.deepEqual([...placeList(['a', 'b', 'x'], at({ a: 0, b: 1 }))], [['x', 2]])
  // two of one place: in the order of their ids they stay, the other way round one was moved
  assert.deepEqual([...placeList(['a', 'b', 'c'], at({ a: 1, b: 1, c: 2 }))], [])
  assert.deepEqual([...placeList(['b', 'a', 'c'], at({ a: 1, b: 1, c: 2 }))], [['a', 1.5]])
  assert.deepEqual(
    [...placeList(['x', 'y'], at({}))],
    [
      ['x', 0],
      ['y', 1]
    ]
  )
  // c moved to the front: it keeps its place, the others go after it
  assert.deepEqual(
    [...placeList(['c', 'a', 'b'], at({ a: 0, b: 1, c: 2 }))],
    [
      ['a', 3],
      ['b', 4]
    ]
  )
})

void test('hidden exercises (#226): one record per hidden exercise and per rule, joined back as maps', () => {
  const S = {
    exHidden: { '0025': { hidden: true, _ts: 5 }, '5915': { hidden: false, _ts: 10 } },
    exHideRules: { 'cat=yoga': { hidden: true, _ts: 10 } }
  }
  const recs = splitProfile(S)
  assert.deepEqual(
    recs.map(r => [r.kind, r.id]).sort((a, b) => String(a[1]).localeCompare(String(b[1]))),
    [
      ['map_entry', 'exHidden:0025'],
      ['map_entry', 'exHidden:5915'],
      ['map_entry', 'exHideRules:cat=yoga']
    ]
  )
  assert.deepEqual(liftColumns('map_entry', 'exHideRules:cat=yoga', null), { map: 'exHideRules', key: 'cat=yoga' })
  const back = joinProfile(recs)
  assert.deepEqual(back.exHidden, S.exHidden)
  assert.deepEqual(back.exHideRules, S.exHideRules)
})

test('a weigh-in in the other unit is converted, and one that cannot be read stays as it is', () => {
  const rec = (id: string, data: unknown) => ({ kind: 'weigh_in' as const, id, data, unit: 'kg' })
  const fine = rec('a', { id: 'a', d: '2026-12-01', at: null, w: 80, seen: { t: 1, kg: 80.05 }, body: { water: 45 } })
  const lost = rec('b', { id: 'b', w: 80 })
  const out = dataIn([fine, lost], 'lb', 'kg')
  assert.deepEqual(out.get(fine), { ...(fine.data as object), w: 176.4 })
  assert.equal(out.has(lost), false)
})

test('a script that knows a day by its weight alone corrects the reading that comes from, and leaves the rest', () => {
  const [day] = SAMPLE.bodyweight
  const after = (bodyweight: unknown[]) =>
    (
      withDayEdits(SAMPLE, { ...SAMPLE, bodyweight }, 99).bodyweight as {
        ins?: { id: string; w: number; t: number }[]
      }[]
    )[0]?.ins
  assert.deepEqual(
    after([{ ...day, w: 80 }])?.map(r => [r.id, r.w]),
    [
      ['a', 80],
      ['b', 82]
    ]
  )
  assert.deepEqual(
    after([{ d: day?.d, w: 80, t: 50 }])?.map(r => [r.id, r.w]),
    [
      ['a', 80],
      ['b', 82]
    ]
  )
  assert.deepEqual(after([{ d: day?.d, w: day?.w }]), day?.ins)
  // One that writes the readings is taken at its word.
  assert.deepEqual(
    after([{ ...day, w: 1, ins: [{ id: 'a', d: day?.d, w: 79 }] }])?.map(r => r.w),
    [79]
  )
})
