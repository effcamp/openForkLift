// @vitest-environment happy-dom
// Plan's Undo: a routine deleted and put back is what it was, in its place in the list and on its weekdays.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEF, useStore } from '../store/useStore.ts'
import { useUI } from '../store/useUI.ts'
import { deleteRoutineWithUndo } from './Plan.tsx'

vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }))
vi.mock('../lib/sound.ts', () => ({ prepareAudio: vi.fn(), beep: vi.fn(), chime: vi.fn(), vibrate: vi.fn(), alertBuzz: vi.fn(), unlock: vi.fn() }))
vi.mock('../lib/api.ts', () => ({ api: vi.fn(() => Promise.resolve({})), beacon: vi.fn(), appBase: () => '/' }))

const clone = value => JSON.parse(JSON.stringify(value))
const routine = (id, name, ts) => ({ id, name, emoji: null, _ts: ts, ex: [{ id: '0025', sets: 3, reps: 5 }] })
const ids = list => list.map(r => r.id)
const S = () => useStore.getState().S
const undo = () => useUI.getState().runToastAction()

// The copy both devices share before anything happens.
const shared = () => Object.assign(clone(DEF), {
  _ts: 1000,
  routines: [routine('a', 'Push', 900), routine('b', 'Pull', 900), routine('c', 'Legs', 900)],
  week: { 1: ['a', 'b'], 3: ['b'], 5: ['c'] },
})
beforeEach(() => {
  localStorage.clear()
  useStore.setState({ S: shared(), user: null })
})
afterEach(() => { localStorage.clear() })

describe('Undo of a routine deleted in Plan', () => {
  it('puts it back as it was, in its place and on its weekdays', () => {
    const before = clone(S())
    expect(deleteRoutineWithUndo('b')).toBe(true)
    expect(ids(S().routines)).toEqual(['a', 'c'])
    useStore.getState().update(s => { s.restSec = 75 })
    undo()
    expect(S().routines).toEqual(before.routines)
    expect(S().week).toEqual(before.week)
    expect(S().restSec).toBe(75)
  })
})
