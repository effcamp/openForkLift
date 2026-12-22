// Warm-ups that were passed over stay in the finished workout, unticked and in their place: what comes after a finish
// goes by where a row is, and the next session's warm-ups are read from them.
import { describe, expect, it } from 'vitest'
import { buildCompletedWorkout } from '@forklift/core/finish-workout'
import type { Entry, SetRow, State, Workout } from '@forklift/core/model'
import { isWarmupRow } from '@forklift/core/workout-model'
import type { StoreState } from '../store/useStore.ts'
import { applyReopen, reopenRecord } from './forgotten-workout.ts'
import { lateTap } from './late-taps.ts'
import { editChangesNothing, editCompletedSession } from './session-edit.ts'
import { buildCombinedEntries } from './session-merge.ts'

const BENCH = '0025'
const warm: SetRow = { w: 33, r: 8, done: false, phase: 'warmup', edited: true }
const set = (w: number, done = false): SetRow => ({ w, r: 5, done, ...(done ? { at: w * 1000 } : {}) })
const session = (sets: SetRow[]): Workout => ({
  id: 'w',
  d: '2026-12-22',
  start: 1000,
  routineIds: ['r'],
  entries: [{ id: BENCH, rid: 'r', target: { mode: 'reps', sets: 3, reps: 5 }, sets }]
})
const finished = (active: Workout): State => ({
  unit: 'kg',
  exWeights: {},
  routines: [{ id: 'r', name: 'Push', ex: [{ id: BENCH, sets: 3, reps: 5, weight: 60 }] }],
  workouts: [buildCompletedWorkout(active, { end: 90_000 })],
  active: null
})
const weights = (e: Entry | undefined) => e?.sets.map(s => [s.w, !!s.done])

describe('after a finish with warm-ups passed over', () => {
  it('a reopened workout has its sets as they were', () => {
    const active = session([warm, warm, set(60, true), set(61, true), set(62)])
    const s = finished(active)
    expect(applyReopen(s, reopenRecord(s, active, { id: 'w' }))).toBe(true)
    expect(weights(s.active?.entries[0])).toEqual(weights(active.entries[0]))
  })

  it('a late tap ticks the set it was for', () => {
    const st = { S: finished(session([warm, set(60, true), set(61), set(62)])) }
    const store = { ...st, update: (f: (s: State) => void) => f(st.S), asideTap: () => false }
    expect(
      lateTap(store as unknown as StoreState, { id: 't', wid: 'w', exId: BENCH, entryIdx: 0, setIdx: 2, at: 80_000 })
    ).toBe(true)
    expect(weights(st.S.workouts[0]?.entries[0])).toEqual([
      [33, false],
      [60, true],
      [61, true],
      [62, false]
    ])
  })

  it('a look at it in the editor changes nothing', () => {
    const s = finished(session([warm, set(60, true)]))
    editCompletedSession(s, 'w')
    expect(editChangesNothing(s)).toBe(true)
  })

  it('the next session still opens with the warm-up you set', () => {
    const s = { ...finished(session([warm, set(60, true), set(60, true), set(60, true)])), startFrom: 'last' }
    const next = buildCombinedEntries(s, ['r']).entries[0]
    expect(next?.sets.filter(isWarmupRow).map(r => r.w)).toEqual([33])
  })
})
