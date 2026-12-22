import { describe, it, expect } from 'vitest'
import { finishedCut, hasOpenSets, isOff, isOpen, liveRows, noteCut, withOpenSetsCut } from '../cut-sets.ts'
import { buildCompletedWorkout } from '../finish-workout.ts'
import { setUnitsTotal } from '../history.ts'
import { markerAfterSkip } from '../supersetFlow.ts'

// Sets cut for time (#475): what a running session counts, and what its finished workout says.
const set = (done = false, extra = {}) => ({ w: 60, r: 8, done, ...extra })
const entry = (sets, extra = {}) => ({ id: 'bench', target: { sets: 3, reps: 8, mode: 'reps' }, sets, ...extra })
// Takes rows off the way the workout screen does: gone first, then noted.
const cutRows = (e, ...at) => {
  const gone = e.sets.filter((_, k) => at.includes(k))
  e.sets = e.sets.filter((_, k) => !at.includes(k))
  noteCut(e, gone)
  return e
}
const finish = active => buildCompletedWorkout({ start: 1, ...active }, { workouts: [], exWeights: {} }, 1000)

describe('a skipped exercise', () => {
  it('has nothing open and keeps only what was logged', () => {
    const e = entry([set(true), set(), set()])
    expect(hasOpenSets(e)).toBe(true)
    e.skipped = true
    expect(hasOpenSets(e)).toBe(false)
    expect(liveRows(e)).toHaveLength(1)
    expect(e.sets).toHaveLength(3)
  })

  it('counts its done sets only towards the session', () => {
    const entries = [entry([set(true), set(), set()], { skipped: true }), entry([set(), set()])]
    expect(setUnitsTotal(entries)).toBe(3)
  })

  it('is saved with the sets it had and how many were cut, never with the mark', () => {
    const [saved] = finish({ entries: [entry([set(true), set(), set()], { skipped: true })] }).entries
    expect(saved.sets).toHaveLength(1)
    expect(saved.cut).toBe(2)
    expect(saved).not.toHaveProperty('skipped')
  })

  it('does not count an open warm-up as a cut set', () => {
    const e = entry([set(false, { type: 'warmup' }), set(true), set(true), set()], { skipped: true })
    expect(finishedCut(e)).toBe(1)
  })
})

// Going straight to the work sets says it: the warm-ups above are not coming any more.
describe('warm-ups passed over', () => {
  const warm = (done = false) => set(done, { phase: 'warmup' })
  const off = e => e.sets.map((_, i) => isOff(e, i))

  it('are off once a work set below is done, and back when it is unticked', () => {
    const e = entry([warm(true), warm(), set(), set()])
    expect(off(e)).toEqual([false, false, false, false])
    e.sets[2].done = true
    expect(off(e)).toEqual([true, true, false, false])
    expect(e.sets.map((_, i) => isOpen(e, i))).toEqual([false, false, false, true])
    e.sets[2].done = false
    expect(e.sets.map((_, i) => isOpen(e, i))).toEqual([false, true, true, true])
  })

  it('go with one side of a per-side set, not with a done warm-up or a work set above them', () => {
    const side = done => ({ w: 20, r: 8, done })
    expect(off(entry([warm(), set(false, { sides: { L: side(true), R: side(false) } })]))).toEqual([true, false])
    expect(off(entry([warm(), warm(true), set()]))).toEqual([false, false, false])
    expect(off(entry([set(true), warm(), set()]))).toEqual([false, false, false])
  })

  it('hold nothing open and are not counted, but stay in the saved workout, in their place', () => {
    const e = entry([warm(true), warm(), set(true), set(true)])
    expect(hasOpenSets(e)).toBe(false)
    expect(setUnitsTotal([e])).toBe(3)
    expect(liveRows(e)).toHaveLength(3)
    expect(finishedCut(e)).toBe(0)
    const [saved] = finish({ entries: [e] }).entries
    expect(saved.sets.map(s => s.done)).toEqual([true, false, true, true])
    expect(saved).not.toHaveProperty('cut')
  })
})

describe('sets taken off', () => {
  it('are counted, up to what the plan asked for', () => {
    expect(cutRows(entry([set(true), set(true), set()]), 2).cut).toBe(1)
    // A fourth set was added on top of three: taking it off again is no cut.
    expect(cutRows(entry([set(), set(), set(), set()]), 3)).not.toHaveProperty('cut')
    // Nor is a warm-up or a back-off set.
    expect(cutRows(entry([set(false, { type: 'warmup' }), set(), set(), set()]), 0)).not.toHaveProperty('cut')
    expect(cutRows(entry([set(), set(), set(), set(false, { backoff: true })]), 3)).not.toHaveProperty('cut')
  })

  it('are no cut any more once the set is added back', () => {
    const e = cutRows(entry([set(true), set(true), set()]), 2)
    e.sets.push(set(true))
    expect(finishedCut(e)).toBe(0)
  })

  it('leave a set that is still there and unticked a miss', () => {
    const e = cutRows(entry([set(true), set(), set()]), 2)
    const [saved] = finish({ entries: [e] }).entries
    expect(saved.cut).toBe(1)
    expect(saved.sets).toHaveLength(2)
  })

  it('count a per-side hold as one set', () => {
    const hold = side => ({ sec: 30, done: false, side })
    const e = {
      id: 'plank', target: { sets: 2, sec: 30, mode: 'time', perSide: true },
      sets: [hold('L'), hold('R'), hold('L'), hold('R')],
    }
    expect(cutRows(e, 2, 3).cut).toBe(1)
  })
})

describe('an entry without either field', () => {
  it('is saved as it always was', () => {
    const [saved] = finish({ entries: [entry([set(true), set(true), set()])] }).entries
    expect(saved.sets).toHaveLength(3)
    expect(saved).not.toHaveProperty('cut')
  })
})

describe('running out of time', () => {
  it('cuts every open set and leaves the running session alone', () => {
    const active = { entries: [entry([set(true), set(), set()]), entry([set(true), set(true), set(true)])] }
    const cut = withOpenSetsCut(active)
    expect(cut.entries.map(e => !!e.skipped)).toEqual([true, false])
    expect(active.entries[0]).not.toHaveProperty('skipped')
    expect(finish(cut).entries.map(e => e.cut)).toEqual([2, undefined])
  })
})

describe('where the session goes after a skip', () => {
  const units = [[0, 1], [2]]
  const open = () => entry([set(), set()])
  it('carries on with the superset partner, then the next exercise', () => {
    const entries = [open(), open(), open()]
    entries[0].skipped = true
    expect(markerAfterSkip(entries, units, 0, 0)).toBe(1)
    entries[1].skipped = true
    expect(markerAfterSkip(entries, units, 1, 1)).toBe(2)
  })
  it('stays when another exercise is the current one, or nothing is left', () => {
    const entries = [open(), open(), open()]
    entries[2].skipped = true
    expect(markerAfterSkip(entries, units, 2, 0)).toBe(0)
    entries[0].skipped = true
    entries[1].skipped = true
    expect(markerAfterSkip(entries, units, 1, 1)).toBe(1)
  })
})
