import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { buildDemoState } from '@forklift/core/demoSeed'
import { checkProfile, checkRecords } from './saved-data.ts'
import { LIST_KINDS, MAP_KINDS, ENTRY_MAPS } from './profile-records.ts'
import type { SyncedRecord } from './record-sync.ts'

type Loose = Record<string, unknown>
const set = (more: Loose = {}): Loose => ({ w: 60, r: 8, done: true, ...more })
const good = () => ({
  workouts: [{ id: 'w1', d: '2026-11-01', entries: [{ id: '0025', sets: [set()] }] }] as unknown[],
  routines: [{ id: 'r1', name: 'Push', ex: [{ id: '0025', sets: 3, reps: 8 }] }] as unknown[],
  bodyweight: [{ d: '2026-11-01', w: 81.4 }] as unknown[],
  customEx: [{ id: 'c1', n: 'trap bar deadlift' }] as unknown,
  exNotes: { '0025': 'seat 4' } as Loose,
  unit: 'kg' as unknown
})
const ids = (l: unknown) => (l as { id: string }[]).map(x => x.id)

describe('checkProfile', () => {
  it('hands a healthy copy back untouched, the very same object', () => {
    const s = good()
    const r = checkProfile(s)
    expect(r.broken).toEqual([])
    expect(r.state).toBe(s)
    const demo = buildDemoState()
    expect(checkProfile(demo)).toEqual({ state: demo, broken: [] })
  })

  it('lets what it does not know through: a newer app may have written it', () => {
    const s = {
      ...good(),
      newThing: { deep: [null, 1] },
      workouts: [{ id: 'w', d: '2026-11-01', entries: [], mood: [3] }]
    }
    expect(checkProfile(s).state).toBe(s)
  })

  it('never judges the numbers: a huge or negative set stays', () => {
    const s = { workouts: [{ id: 'w', d: '2026-11-01', entries: [{ id: '1', sets: [set({ w: -5, r: 1e9 })] }] }] }
    expect(checkProfile(s).broken).toEqual([])
  })

  // QA 1.4.5: `"workouts": [{...}, null, 5]` left every screen on "Something went wrong".
  it('leaves out what is no workout, keeps the rest in order, and hands back each original', () => {
    const s = good()
    s.workouts = [null, s.workouts[0], 5, { id: 'w2', entries: [] }, { id: 'w3', d: '2026-11-03', entries: [] }]
    const r = checkProfile(s)
    expect(ids(r.state.workouts)).toEqual(['w1', 'w3'])
    expect(r.broken.map(b => [b.key, b.data, b.gone])).toEqual([
      ['workout:#0', null, true],
      ['workout:#2', 5, true],
      ['workout:w2', { id: 'w2', entries: [] }, true]
    ])
    expect(s.workouts.length).toBe(5) // the caller's object is not changed
  })

  it('takes out only the broken row of a workout, and keeps the whole original', () => {
    const w = {
      id: 'w2',
      d: '2026-11-02',
      note: { x: 1 },
      entries: [null, { id: '0043' }, { id: '0043', sets: [null, set({ rpe: {} }), 7] }]
    }
    const r = checkProfile({ workouts: [w] })
    expect(r.state.workouts).toEqual([
      {
        id: 'w2',
        d: '2026-11-02',
        entries: [
          { id: '0043', sets: [] },
          { id: '0043', sets: [set()] }
        ]
      }
    ])
    expect(r.broken).toMatchObject([{ key: 'workout:w2', lost: true, gone: false, data: w }])
    expect(w.entries.length).toBe(3)
  })

  it('takes out a list that is a number, also from a set that is otherwise plain', () => {
    const w = (sets: Loose[]) => ({ workouts: [{ id: 'w', d: '2026-11-01', entries: [{ id: '1', sets }] }] })
    const r = checkProfile(w([set({ drops: 5, sides: 'x' }), set({ drops: [{ w: 40, r: 6 }] })]))
    expect(r.state).toEqual(w([set(), set({ drops: [{ w: 40, r: 6 }] })]))
  })

  it('turns a number saved as text back into the number, with nothing lost', () => {
    const s = { ...good(), bodyweight: [{ d: '2026-11-01', w: '81.4' }], restSec: '90' }
    const r = checkProfile(s)
    expect(r.state).toMatchObject({ bodyweight: [{ d: '2026-11-01', w: 81.4 }], restSec: 90 })
    expect(r.broken.map(b => b.lost)).toEqual([false, false])
  })

  it('gives a routine with no exercise list an empty one, and drops one without an id', () => {
    const s = {
      routines: [
        { id: 'r2', name: 'Empty' },
        { name: 'no id', ex: [] },
        { id: 'r3', ex: [null, { id: '0043' }, { sets: 3 }] }
      ]
    }
    expect(checkProfile(s).state.routines).toEqual([
      { id: 'r2', name: 'Empty', ex: [] },
      { id: 'r3', ex: [{ id: '0043' }] }
    ])
  })

  it('a whole list or map that is none starts empty; a setting that does not fit is left out', () => {
    const r = checkProfile({ ...good(), customEx: 'nope', exNotes: ['a'], unit: 'stone', week: [1] })
    expect(r.state).toMatchObject({ customEx: [], exNotes: {} })
    expect('unit' in r.state || 'week' in r.state).toBe(false)
    expect(r.broken.map(b => [b.key, !!b.whole])).toEqual([
      ['exercise:', true],
      ['map_entry:exNotes:', true],
      ['setting:unit', false],
      ['setting:week', false]
    ])
  })

  it('mends inside a value that may have more than one shape', () => {
    const r = checkProfile({ exWeights: { a: { w: '65' } }, week: { 1: ['r1', null], 2: 'r2' } })
    expect(r.state).toEqual({ exWeights: { a: { w: 65 } }, week: { 1: ['r1'], 2: 'r2' } })
  })

  it('names the rows that a row left out renames', () => {
    const r = checkProfile({
      bodyweight: [
        { d: '2026-11-01', w: 'x' },
        { d: '2026-11-01', w: 80 }
      ]
    })
    expect(r.broken.map(b => [b.key, b.lost])).toEqual([
      ['weigh_in:2026-11-01', true],
      ['weigh_in:2026-11-01#2', false],
      ['weigh_in:2026-11-01', false]
    ])
  })

  it('a null where a list belongs is an empty list, with nothing to set aside', () => {
    const r = checkProfile({ ...good(), workouts: null })
    expect(r.state.workouts).toEqual([])
    expect(r.broken).toMatchObject([{ key: 'workout:', whole: true, lost: false }])
  })

  it('reads every shape older versions wrote', () => {
    const s = {
      week: { 1: 'rA', 3: ['rB', 'rC'], 5: null },
      balanceOverrides: { 'a:b': '0025', 'a:c': { id: null, _ts: 1 } },
      workouts: [
        {
          d: '2025-01-01',
          start: 1,
          routineId: 'rA',
          entries: [{ id: 25, sets: [{ min: 15, speed: 6, done: true }], topW: null }]
        }
      ],
      bodyweight: [{ d: '2025-01-01', w: null, t: 3, gone: { a: 1 } }],
      exWeights: { '0025': { w: 65, d: '2026-07-13' } },
      active: { id: 'running', entries: [] }
    }
    expect(checkProfile(s)).toEqual({ state: s, broken: [] })
  })

  it('whatever it is given: it ends, changes nothing it was given, and what it answers fits', () => {
    const fields = [
      ...Object.values(LIST_KINDS),
      ...Object.values(MAP_KINDS),
      ...ENTRY_MAPS,
      'active',
      'week',
      'queue',
      'unit',
      'restSec'
    ]
    const keys = ['id', 'd', 'entries', 'sets', 'ex', 'w', 'sides', 'L', 'R', 'ins', 'drops', '_ts', 'ids', 'x']
    const json = fc.letrec(tie => ({
      v: fc.oneof(
        { maxDepth: 5 },
        fc.constantFrom(null, 'kg', '12', '', 3, true, undefined),
        fc.array(tie('v'), { maxLength: 4 }),
        fc.dictionary(fc.constantFrom(...keys), tie('v'), { maxKeys: 6 })
      )
    })).v
    fc.assert(
      fc.property(fc.dictionary(fc.constantFrom(...fields), json, { noNullPrototype: true }), doc => {
        const before = structuredClone(doc)
        const { state } = checkProfile(doc)
        expect(doc).toEqual(before)
        expect(checkProfile(state).broken).toEqual([])
      }),
      { numRuns: 400 }
    )
  })
})

describe('checkRecords', () => {
  const rec = (kind: string, id: string, data: unknown, more = {}) =>
    ({ kind, id, data, version: 1, seq: 1, ord: null, deleted: false, ...more }) as SyncedRecord
  it('mends what it can, marks what it cannot read, and leaves deletions and unknown kinds alone', () => {
    const fine = [
      rec('workout', 'w1', { id: 'w1', d: '2026-11-01', entries: [] }),
      rec('workout', 'w2', null, { deleted: true }),
      rec('setting', 'brandNew', [1]),
      rec('map_entry', 'newMap:a', 5),
      rec('someday', 'x', 5)
    ]
    expect(checkRecords(fine).records).toBe(fine)
    const { records, broken } = checkRecords([
      rec('workout', 'w3', 'gone'),
      rec('map_entry', 'exNotes:0025', 4),
      rec('weigh_in', '2026-11-01', { d: '2026-11-01', w: '80' })
    ])
    expect(records.map(r => [r.unread, r.data])).toEqual([
      [true, 'gone'],
      [true, 4],
      [undefined, { d: '2026-11-01', w: 80 }]
    ])
    expect(broken.map(b => b.lost)).toEqual([true, true, false])
  })
})
