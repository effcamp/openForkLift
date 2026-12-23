// The places of the daily check-in (lib/sore-spots.ts): which are offered first, and that they never leave the order of a body.
import { describe, expect, it } from 'vitest'
import { MUSCLES } from '@forklift/core/muscles'
import { SPOTS, firstSpots, spotMuscles, spotsIn } from './sore-spots.ts'

const TODAY = '2026-11-06'
const NOW = new Date('2026-11-06T09:00:00').getTime()
const did = (d, ...ex) => ({ id: d, d, entries: ex.map(([id, n]) => ({ id, sets: Array.from({ length: n }, () => ({ w: 50, r: 8, done: true })) })) })
const BENCH = '0025', CURL = '0294', SQUAT = '0043'

describe('the places', () => {
  it('run from the top of the body to the bottom, each muscle of the map in one of them', () => {
    expect(SPOTS.map(s => s.name)).toEqual(['Shoulders', 'Chest', 'Back', 'Arms', 'Abs', 'Lower back', 'Glutes', 'Quads', 'Hamstrings', 'Calves'])
    expect(SPOTS.flatMap(s => s.muscles).sort()).toEqual([...MUSCLES].sort())
  })
  it('are read back in that order, whatever is stored', () => {
    expect(spotsIn(['calves', 'shoulders', 'elbow', 'calves'])).toEqual(['shoulders', 'calves'])
    expect(spotsIn('quads')).toEqual([])
    expect(spotMuscles(['shoulders', 'glutes'])).toEqual(['front-delts', 'side-delts', 'rear-delts', 'gluteal'])
  })
})

describe('the ones offered first', () => {
  const at = ids => ids.map(id => SPOTS.findIndex(s => s.id === id))
  const inOrder = ids => expect(at(ids)).toEqual([...at(ids)].sort((a, b) => a - b))
  it('six, with those trained lately among them, in the order of a body', () => {
    const got = firstSpots({ workouts: [did('2026-11-05', [CURL, 9], [BENCH, 3])] }, TODAY, NOW)
    expect(got).toHaveLength(6)
    for (const id of ['arms', 'chest', 'shoulders']) expect(got).toContain(id)
    inOrder(got)
  })
  it('go by the last days only, and by what was done, not by what was planned', () => {
    const old = firstSpots({ workouts: [did('2026-10-20', [CURL, 9])] }, TODAY, NOW)
    expect(old).toEqual(firstSpots({}, TODAY, NOW))
    expect(old).not.toContain('arms')
    const open = did('2026-11-05', [CURL, 9])
    for (const s of open.entries[0].sets) s.done = false
    expect(firstSpots({ workouts: [open] }, TODAY, NOW)).toEqual(old)
  })
  it('leave out what was worked least when more than six were', () => {
    const got = firstSpots({ workouts: [did('2026-11-04', [SQUAT, 8], ['0032', 6]), did('2026-11-05', [BENCH, 8], [CURL, 8], ['0027', 6])] }, TODAY, NOW)
    expect(got).toHaveLength(6)
    expect(got).toEqual(expect.arrayContaining(['chest', 'arms', 'glutes']))
    inOrder(got)
  })
  it('count sport outside the gym', () => {
    const got = firstSpots({ activities: { a: { id: 'a', sport: 'run', d: '2026-11-05', min: 60, _ts: 1 } } }, TODAY, NOW)
    expect(got).toContain('calves')
    inOrder(got)
  })
})
