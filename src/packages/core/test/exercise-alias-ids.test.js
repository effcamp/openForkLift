/* The id of a drawing that is no exercise of its own (the female figure of a male exercise,
   EXALIAS) looks up the exercise it draws, and a plan file or an import may carry one.
   On the way in it becomes the exercise's own id, so the app goes on storing exercise ids only;
   ids already in state are never rewritten. */
import { describe, expect, it } from 'vitest'
import { EXALIAS } from '../exercises-data.ts'
import { EXIDX, canonicalExId } from '../exercises.ts'

const [ALIAS, TO] = Object.entries(EXALIAS).find(([id, to]) => EXIDX[to] && !Object.keys(EXIDX).includes(id))
const state = () => ({
  unit: 'kg', lang: 'en', customEx: [], workouts: [], bodyweight: [], exWeights: {}, dayPlan: {}, week: {},
  routines: [{ id: 'r1', name: 'Old', ex: [{ id: ALIAS, sets: 3, reps: 10, mode: 'reps' }, { id: '0001', sets: 3, reps: 10, mode: 'reps' }] }],
})
const plan = ex => JSON.stringify({ opengym_plan: 1, unit: 'kg', routines: [{ id: 'p1', name: 'Shared', ex }], customEx: [] })

describe('canonicalExId', () => {
  it('turns a drawing id into its exercise and leaves everything else alone', () => {
    expect(EXIDX[ALIAS]).toBe(EXIDX[TO])
    expect(canonicalExId(ALIAS)).toBe(TO)
    expect(canonicalExId(TO)).toBe(TO)
    expect(canonicalExId('k3x9custom')).toBe('k3x9custom')
    expect(canonicalExId(undefined)).toBe(undefined)
    expect(canonicalExId('constructor')).toBe('constructor')
  })
})

