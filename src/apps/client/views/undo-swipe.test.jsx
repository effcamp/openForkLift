// @vitest-environment happy-dom
// Undo after a swipe: an exercise taken out of a routine, a routine taken out of the loop. All is as it was, and what was
// changed in between stays.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn(), useParams: () => ({}) }))
vi.mock('../lib/sound.ts', () => ({ prepareAudio: vi.fn(), beep: vi.fn(), chime: vi.fn(), vibrate: vi.fn(), alertBuzz: vi.fn(), unlock: vi.fn() }))
vi.mock('../lib/api.ts', () => ({ api: vi.fn(() => Promise.resolve({})), beacon: vi.fn(), appBase: () => '/' }))
vi.mock('../components/Media.tsx', () => ({ Thumb: () => null }))
vi.mock('../components/BodyMap.tsx', () => ({ default: () => null }))

import { DEF, useStore } from '../store/useStore.ts'
import { useUI } from '../store/useUI.ts'
import { takeOutOfLoop } from './Plan.tsx'
import { removeRoutineExercise } from './RoutineEdit.tsx'
import { saveRotation } from '@forklift/core/rotation'

const clone = v => JSON.parse(JSON.stringify(v))
const S = () => useStore.getState().S
const undo = () => useUI.getState().runToastAction()
const ex = (id, sets) => ({ id, sets, reps: 8, weight: 40 })
const profile = () => Object.assign(clone(DEF), {
  routines: [
    { id: 'a', name: 'Push', ex: [ex('0025', 3), ex('0198', 3), ex('0586', 3)] },
    { id: 'b', name: 'Pull', ex: [ex('0586', 3)] },
    { id: 'c', name: 'Legs', ex: [ex('0198', 5)] },
  ],
  week: { 1: ['a', 'b'], 3: ['b'], 5: ['c'] },
})

beforeEach(() => { localStorage.clear(); useStore.setState({ S: profile(), user: null }) })
afterEach(() => { localStorage.clear() })

describe('Undo of an exercise swiped out of a routine', () => {
  it('puts the exercises back as they were', () => {
    const before = clone(S().routines)
    removeRoutineExercise('a', 0)
    expect(S().routines[0].ex.map(e => e.id)).toEqual(['0198', '0586'])
    undo()
    expect(S().routines).toEqual(before)
  })
  it('after another edit of the routine puts the exercise back and leaves the rest', () => {
    removeRoutineExercise('a', 0)
    useStore.getState().update(s => { s.routines[0].ex[0].sets = 4 })
    undo()
    expect(S().routines[0].ex.map(e => `${e.id}x${e.sets}`)).toEqual(['0025x3', '0198x4', '0586x3'])
  })
})

describe('Undo of a routine taken out of the loop', () => {
  const setSeq = ids => useStore.getState().update(s => { saveRotation(s, ids, 'Loop') })
  it('puts the loop and its round back as they were', () => {
    useStore.getState().update(s => { s.scheduleMode = 'rotation'; saveRotation(s, ['a', 'b', 'c'], 'Loop') })
    const before = clone([S().rotation, S().queue])
    expect(takeOutOfLoop('b', setSeq, ['a', 'b', 'c'], 'Loop')).toBe(true)
    expect(S().queue.ids).toEqual(['a', 'c'])
    undo()
    expect([S().rotation, S().queue]).toEqual(before)
  })
})
