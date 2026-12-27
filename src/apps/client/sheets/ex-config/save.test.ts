// @vitest-environment happy-dom
// What the exercise settings sheet writes: only what was picked, so a plan keeps its shape.
import { describe, expect, it } from 'vitest'
import { EXIDX } from '@forklift/core/exercises'
import { DEF } from '../../store/useStore.ts'
import type { ExCfg, State } from '@forklift/core/model'
import { draftOf, heldToRange } from './draft.ts'
import { configToSave } from './save.ts'

const BENCH = '0025' // barbell bench press
const TREADMILL = '2259'
const draft = (c: ExCfg, id = BENCH, S: Partial<State> = {}) => {
  const ex = EXIDX[id]
  if (!ex) throw new Error(`no exercise ${id}`)
  return draftOf({
    ex,
    live: { ...structuredClone(DEF), prog: 'off', ...S },
    c,
    setC: () => {},
    routine: null,
    freestyle: false,
    cardioEx: id === TREADMILL
  })
}
const saved = (c: ExCfg, id?: string, S?: Partial<State>) => configToSave(draft(c, id, S))

describe('what the exercise settings sheet saves', () => {
  it('writes only the target when nothing else was picked', () => {
    expect(saved({ sets: 3, reps: 8, weight: 60, note: '  ', restSec: 0, warmupSets: 0 })).toEqual({
      sets: 3,
      mode: 'reps',
      reps: 8,
      weight: 60
    })
  })

  it('writes each kind of target in its own fields', () => {
    expect(saved({ mode: 'time', sets: 2, sec: 40, reps: 9 })).toEqual({ sets: 2, mode: 'time', sec: 40, weight: 0 })
    expect(saved({ mode: 'distance', sets: 2, m: 30, weight: 20 })).toEqual({
      sets: 2,
      mode: 'distance',
      m: 30,
      weight: 20
    })
    expect(saved({ sets: 1, min: 25, speed: 6, weight: 5, incline: 0 }, TREADMILL)).toEqual({
      sets: 1,
      min: 25,
      speed: 6
    })
  })

  it('keeps the rests that were picked, "no timer" included', () => {
    expect(
      saved({ sets: 3, reps: 8, restOff: true, nextRestSec: 90, warmupRestSec: 30, sideRestSec: 10 })
    ).toMatchObject({ restOff: true, nextRestSec: 90, warmupRestSec: 30 })
    // The rest between sides needs sides.
    expect(saved({ sets: 3, reps: 8, sideRestSec: 10 })).not.toHaveProperty('sideRestSec')
    expect(saved({ sets: 3, reps: 8, side: true, sideRestSec: 10 })).toHaveProperty('sideRestSec', 10)
  })

  it('keeps a countdown of its own, off included, for a hold only', () => {
    expect(saved({ mode: 'time', sets: 2, sec: 40, countInSec: 10 })).toHaveProperty('countInSec', 10)
    expect(saved({ mode: 'time', sets: 2, sec: 40, countInSec: 0 })).toHaveProperty('countInSec', 0)
    expect(saved({ sets: 3, reps: 8, countInSec: 10 })).not.toHaveProperty('countInSec')
  })

  it('stores an even total for per-side reps, and no more sets than a workout can hold', () => {
    expect(saved({ sets: 999, reps: 15, side: true })).toMatchObject({ sets: 50, reps: 16, side: true })
  })

  it('a pyramid sets the flat target and leaves out what would reshape its sets', () => {
    const out = saved({
      sets: 3,
      reps: 8,
      mode: 'reps',
      pyramid: [12, 8, 'max'],
      intensifier: { type: 'dropset', count: 1, pct: 20 },
      lastToFailure: true
    })
    expect(out.pyramid).toEqual([12, 8, 'max'])
    expect(out.sets).toBe(3)
    expect(out).not.toHaveProperty('intensifier')
    expect(out).not.toHaveProperty('lastToFailure')
  })

  it('holds a drop-set left half typed to its minimums', () => {
    const intensifier = { type: 'dropset', count: 0, pct: 0 } as ExCfg['intensifier']
    expect(saved({ sets: 3, reps: 8, intensifier }).intensifier).toEqual({ type: 'dropset', count: 1, pct: 5 })
  })

  it('keeps the bottom of the range only for a rule that climbs one', () => {
    expect(saved({ sets: 3, reps: 10, repsMin: 8, prog: 'double' })).toMatchObject({ reps: 10, repsMin: 8 })
    expect(saved({ sets: 3, reps: 10, repsMin: 8, prog: 'linear' })).not.toHaveProperty('repsMin')
    const d = draft({})
    expect(heldToRange({ reps: 10, prog: 'double' }, 'reps', d).repsMin).toBeLessThan(10)
    expect(heldToRange({ reps: 10, prog: 'linear' }, 'reps', d)).toEqual({ reps: 10, prog: 'linear' })
  })
})
