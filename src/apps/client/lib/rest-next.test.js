// Q6: the notification at the end of a rest names the set waiting, not just "Next set!".
import { describe, expect, it } from 'vitest'
import { nextSetAfter, restNextLine, restOverTitle } from './rest-next.ts'

const S = (entries, over = {}) => ({ unit: 'kg', active: { id: 'a', cur: 0, entries }, ...over })
const bench = { id: '0025', target: { mode: 'reps' }, sets: [{ w: 80, r: 8, done: true }, { w: 80, r: 8, done: false }] }

describe('the next set, in a line', () => {
  it('names the exercise with weight × reps', () => {
    const line = restNextLine(S([bench]), 0)
    expect(line).toMatch(/, 80 kg × 8$/)
    expect(line.split(', ')[0].length).toBeGreaterThan(2)   // the exercise's own name first
    expect(restOverTitle(line)).toBe('Rest’s over: ' + line)
  })

  it('a hold, a cardio block, bodyweight reps, a per-side set, a warm-up and pounds', () => {
    expect(restNextLine(S([{ id: 'x1', n: 'Plank', target: { mode: 'time', sec: 45 }, sets: [{ done: false }] }]), 0)).toBe('Plank, 45 s')
    expect(restNextLine(S([{ id: 'x2', n: 'Treadmill', target: { mode: 'cardio' }, sets: [{ min: 20, done: false }] }]), 0)).toBe('Treadmill, 20 min')
    expect(restNextLine(S([{ id: 'x3', n: 'Pull-up', target: { mode: 'reps' }, sets: [{ w: 0, r: 8, done: false }] }]), 0)).toBe('Pull-up, 8 reps')
    expect(restNextLine(S([{ id: 'x4', n: 'Lunge', target: { mode: 'reps' }, sets: [{ sides: { L: { w: 20, r: 10, done: false }, R: { w: 20, r: 10, done: false } } }] }]), 0)).toBe('Lunge, 20 kg × 10 per side')
    expect(restNextLine(S([{ id: 'x5', n: 'Squat', target: { mode: 'reps' }, sets: [{ w: 60, r: 5, done: false, phase: 'warmup' }] }]), 0)).toBe('Squat, Warm-up, 60 kg × 5')
    expect(restNextLine(S([{ id: 'x6', n: 'Row', target: { mode: 'reps' }, sets: [{ w: 135, r: 10, done: false }] }], { unit: 'lb' }), 0)).toBe('Row, 135 lb × 10')
  })

  it('moves on to the next exercise once this one is done, and says nothing when all is done', () => {
    const done = { ...bench, sets: bench.sets.map(s => ({ ...s, done: true })) }
    const row = { id: 'x7', n: 'Row', target: { mode: 'reps' }, sets: [{ w: 50, r: 12, done: false }] }
    expect(restNextLine(S([done, row]), 0)).toBe('Row, 50 kg × 12')
    expect(restNextLine(S([done]), 0)).toBe('')
    expect(restOverTitle('')).toBe('Rest’s over. Next set!')
    expect(restNextLine({}, 0)).toBe('')
  })
})

const set = (w, r, done = false, extra = {}) => ({ w, r, done, ...extra })
const entry = (id, sets, target = { mode: 'reps' }, extra = {}) => ({ id, target, sets, ...extra })
const BENCH = '0025', SQUAT = '0043'

describe('what comes next after a rest', () => {
  it('the same exercise, then the next one down the list', () => {
    const a = { entries: [entry(BENCH, [set(80, 8, true), set(80, 8)]), entry(SQUAT, [set(100, 5)])] }
    expect(nextSetAfter(a, 0)).toEqual({ idx: 0, i: 1 })
    a.entries[0].sets[1].done = true
    expect(nextSetAfter(a, 0)).toEqual({ idx: 1, i: 0 })
  })
  it('round and round a superset', () => {
    const a = { entries: [entry(BENCH, [set(80, 8, true), set(80, 8)], undefined, { sg: 'g' }), entry(SQUAT, [set(100, 5), set(100, 5)], undefined, { sg: 'g' })] }
    expect(nextSetAfter(a, 0)).toEqual({ idx: 1, i: 0 })
    a.entries[1].sets[0].done = true
    expect(nextSetAfter(a, 1)).toEqual({ idx: 0, i: 1 })
  })
  it('follows the marker after a round or an exercise, and stays with the exercise between its own sets (#568)', () => {
    const open = [set(80, 8, true), set(80, 8)]
    // Taken out of its superset, or into another one, during the rest after the round it closed.
    const left = { cur: 0, entries: [entry(BENCH, open, undefined, { sg: 'g' }), entry('0294', open, undefined, { sg: 'g' }), entry(SQUAT, open)] }
    expect(nextSetAfter(left, 2, 'superset')).toEqual({ idx: 0, i: 1 })
    expect(nextSetAfter(left, 2, 'set')).toEqual({ idx: 2, i: 1 })
    // The next exercise joined a superset halfway a round: who still owes a set is first, not the first of the superset.
    const joined = { cur: 2, entries: [entry(BENCH, [set(80, 8, true)]), entry('0294', open, undefined, { sg: 'g' }), entry(SQUAT, [set(100, 5)], undefined, { sg: 'g' })] }
    expect(nextSetAfter(joined, 0, 'exercise')).toEqual({ idx: 2, i: 0 })
  })
  it('nothing left, nothing next', () => {
    expect(nextSetAfter({ entries: [entry(BENCH, [set(80, 8, true)])] }, 0)).toBe(null)
  })
})
