import { describe, it, expect } from 'vitest'
import { workoutsCSV, WORKOUT_COLUMNS } from './export-csv.ts'
import { mergeStates } from '@forklift/core/sync-merge'

// Tempo (#572) has to survive every way a profile leaves the app and comes back: the CSV, a
// shared plan, and a sync between two devices.

const workout = {
  id: 'w1', d: '2026-11-02', start: 1, entries: [{
    id: '0025', target: { sets: 2, reps: 8, tempo: '3-1-1-0' },
    sets: [{ w: 60, r: 8, done: true }, { w: 60, r: 6, done: true, tempo: '5-0-1-0' }],
  }],
}



describe('tempo in a sync', () => {
  it('a routine’s tempo set on one device is kept by the merge', () => {
    const base = { _ts: 1, routines: [{ id: 'r1', name: 'Push', ex: [{ id: '0025', sets: 3, reps: 8 }] }], workouts: [] }
    const mine = { ...base, _ts: 3, routines: [{ id: 'r1', name: 'Push', _ts: 3, ex: [{ id: '0025', sets: 3, reps: 8, tempo: '3-1-1-0' }] }] }
    const theirs = { ...base, _ts: 2, workouts: [{ id: 'w9', d: '2026-11-01', entries: [] }] }
    const out = mergeStates(mine, theirs)
    expect(out.routines[0].ex[0].tempo).toBe('3-1-1-0')
    expect(out.workouts.map(w => w.id)).toEqual(['w9'])
  })
})
