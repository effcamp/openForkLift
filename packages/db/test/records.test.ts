// The profile document as records and back (src/records.ts): pure, no database.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { splitProfile, joinProfile, liftColumns } from '../src/records.ts'
import { SAMPLE } from './sample.ts'


test('split: one record per list item, map key and setting; the running workout stays on the device', () => {
  const recs = splitProfile(SAMPLE)
  const ids = (k: string) => recs.filter(r => r.kind === k).map(r => r.id)
  assert.deepEqual(ids('workout'), ['w1', 'w2'])
  assert.deepEqual(ids('routine'), ['r2', 'r1'])
  assert.deepEqual(ids('weigh_in'), ['2026-12-01|10', '2026-12-01|20', '2026-12-02'])
  assert.deepEqual(ids('day_note'), ['2026-12-02'])
  assert.deepEqual(ids('map_entry'), ['exWeights:bench', 'plates:kg'])
  assert.ok(ids('setting').includes('reminder'))
  assert.ok(!recs.some(r => r.id === 'active' || r.id === '_rev'))
})

test('a duplicate id in a list keeps both items', () => {
  const recs = splitProfile({ routines: [{ id: 'r', name: 'a' }, { id: 'r', name: 'b' }] })
  assert.deepEqual(recs.map(r => r.id), ['r', 'r#2'])
  assert.deepEqual((joinProfile(recs).routines as unknown[]).length, 2)
})

test('join puts the document back as it was, lists in their order', () => {
  const { active: _a, _rev: _r, ...want } = SAMPLE
  const back = joinProfile(splitProfile(SAMPLE).reverse())
  assert.deepEqual(back, {
    ...want,
    // every list and map kind is there, empty when it had nothing
    exAliases: {}, exShownName: {}, barWeights: {}, balanceOverrides: {}, loadKind: {}, dbLoad: {}, dumbbells: {},
    stackWeights: {}, exUnit: {}, dayPhotos: {}, exMerged: {}, exGym: {}, sessionTargets: {}, exMedia: {},
    recoverySessions: {}, gymNotes: {}, journalFolders: {}, activities: {},
  })
})

test('lifted columns: a workout\'s day and exercises, a weigh-in\'s day and weight', () => {
  assert.deepEqual(liftColumns('workout', 'w1', SAMPLE.workouts[0]), { date: '2026-12-01', exerciseIds: ['bench', 'row'] })
  assert.deepEqual(liftColumns('weigh_in', 'x', { d: '2026-12-01', w: 81.4 }), { date: '2026-12-01', weight: 81.4 })
  assert.deepEqual(liftColumns('day_note', '2026-12-02', { tag: 'sick' }), { date: '2026-12-02', tag: 'sick' })
  assert.deepEqual(liftColumns('map_entry', 'plates:kg', {}), { map: 'plates', key: 'kg' })
  assert.deepEqual(liftColumns('workout', 'w', { d: 'not a day' }), { date: null, exerciseIds: [] })
})
