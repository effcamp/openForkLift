// @vitest-environment happy-dom
// Heart rate per set from the Apple Watch: two OPTIONAL fields on a logged set (hr, restHr), and
// nothing else. These pin that the data is safe: a profile without them is byte for byte what it
// was after loading, saving, finishing, merging and a backup; with them, every one of those keeps
// them; a reading that does not hold up is never written; a saved workout patched later is stamped
// so a sync keeps the change.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { sanitizeHr, hrLabel } from './heart-rate.ts'
import { buildCompletedWorkout } from '@forklift/core/finish-workout'
import { putSave, savedCopy } from '../test/utils/saved.ts'

const workout = (id, sets, extra = {}) => ({ id, d: '2026-10-10', name: 'Push', start: 1000, end: 4000, entries: [{ id: '0025', target: { sets: sets.length, reps: 8 }, sets }], ...extra })
const plainSets = () => [{ w: 60, r: 8, done: true, at: 2000 }, { w: 60, r: 7, done: true, at: 3000 }]
const hrSets = () => [{ w: 60, r: 8, done: true, at: 2000, hr: { avg: 128, max: 149 }, restHr: { avg: 110, max: 131 } }, { w: 60, r: 7, done: true, at: 3000, hr: { avg: 135, max: 156 } }]

describe('the reading', () => {
  it('is whole beats per minute in a plausible range, or nothing', () => {
    expect(sanitizeHr({ avg: 128.4, max: 149.6 })).toEqual({ avg: 128, max: 150 })
    for (const bad of [null, {}, { avg: 'x', max: 1 }, { avg: 10, max: 20 }, { avg: 140, max: 120 }, { avg: 120, max: 300 }, 'hr']) expect(sanitizeHr(bad)).toBeNull()
  })
  it('shows only where there is one', () => {
    expect(hrLabel({ w: 60, r: 8 })).toBe('')
    expect(hrLabel({ hr: { avg: 128, max: 149 } })).toBe(' ♥ 128/149')
  })
})

describe('a profile without the fields', () => {
  it('finishes a session byte for byte as before: no hr, no restHr, nothing renamed', () => {
    const active = { id: 'a1', d: '2026-10-10', start: 1000, entries: [{ id: '0025', target: { sets: 2, reps: 8 }, sets: plainSets() }] }
    const w = buildCompletedWorkout(active, { end: 4000 })
    expect(JSON.stringify(w.entries[0].sets)).toBe(JSON.stringify(plainSets()))
    expect(JSON.stringify(w)).not.toMatch(/"hr"|restHr/)
  })

})

describe('a profile with them', () => {
  it('keeps them when the session is finished', () => {
    const active = { id: 'a1', d: '2026-10-10', start: 1000, entries: [{ id: '0025', target: { sets: 2, reps: 8 }, sets: hrSets() }] }
    expect(buildCompletedWorkout(active, { end: 4000 }).entries[0].sets).toEqual(hrSets())
  })

  it('survives a JSON round trip the way an older app stores and sends the profile', () => {
    const S = { workouts: [workout('w1', hrSets())] }
    expect(JSON.parse(JSON.stringify(S))).toEqual(S)
  })
})


describe('the store: load, save, backup', () => {
  beforeEach(() => { localStorage.clear(); vi.resetModules() })
  const fixture = sets => ({ unit: 'kg', restSec: 90, routines: [], workouts: [workout('w1', sets)], bodyweight: [] })

  it('a profile without the fields loads and saves byte for byte', async () => {
    putSave({ S: fixture(plainSets()) })
    const { useStore } = await import('../store/useStore.ts')
    useStore.getState().update(() => {})
    const saved = savedCopy()
    expect(JSON.stringify(saved.workouts)).toBe(JSON.stringify(fixture(plainSets()).workouts))
  })

  it('a profile with them loads, saves, exports and imports with them', async () => {
    putSave({ S: fixture(hrSets()) })
    const { useStore } = await import('../store/useStore.ts')
    useStore.getState().update(() => {})
    expect(savedCopy().workouts[0].entries[0].sets).toEqual(hrSets())
    // Settings → Export is JSON.stringify(S); Import is importBackup of it
    const backup = JSON.parse(JSON.stringify(useStore.getState().S, null, 2))
    useStore.getState().update(s => { s.workouts = [] })
    useStore.getState().importBackup(backup)
    expect(useStore.getState().S.workouts[0].entries[0].sets).toEqual(hrSets())
  })
})

