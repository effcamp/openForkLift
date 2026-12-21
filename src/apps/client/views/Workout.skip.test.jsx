// @vitest-environment happy-dom
// Skipping an exercise of a running workout, and taking a set off it (#475).
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { upcomingSets } from '../lib/live-activity.ts'
import { nextSetAfter } from '../lib/rest-next.ts'
import { nextOpenSet } from '../lib/workout-keys.ts'
import { workoutShape } from '../store/profile/saving.ts'
import { useCircuit } from '../store/useCircuit.ts'
import { DEF, useStore } from '../store/useStore.ts'
import { useUI } from '../store/useUI.ts'
import Workout from './Workout.tsx'
import { deleteActiveSet } from './workout/screen/rows.ts'

vi.mock('../lib/sound.ts', () => ({ prepareAudio: vi.fn(), beep: vi.fn(), vibrate: vi.fn(), alertBuzz: vi.fn(), unlock: vi.fn() }))
vi.mock('../lib/api.ts', () => ({ api: vi.fn(() => Promise.resolve({})) }))
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const clone = value => JSON.parse(JSON.stringify(value))
const lift = (id, done = [false, false, false], extra = {}) => ({
  id, target: { mode: 'reps', sets: done.length, reps: 5 }, sets: done.map(d => ({ w: 40, r: 5, done: d })), ...extra
})
const hold = id => ({ id, target: { mode: 'time', sets: 2, sec: 30 }, sets: [{ sec: 30, w: 0, done: false }, { sec: 30, w: 0, done: false }] })
const cardio = id => ({ id, target: { mode: 'cardio', sets: 1, min: 20, speed: 8 }, sets: [{ min: 20, speed: 8, done: false }] })

const A = () => useStore.getState().S.active
let mounted = []
let screen

function mount(node) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  act(() => root.render(node))
  mounted.push(root)
  return host
}
function open(entries, { cur = 0, ...extra } = {}) {
  const S = clone(DEF)
  S.active = { id: 'skip-test', d: '2026-08-11', start: Date.now(), routineId: null, name: 'Push', bw: null, cur, entries, ...extra }
  useStore.setState({ S, user: null })
  screen = mount(<MemoryRouter><Workout /></MemoryRouter>)
}
const unit = at => screen.querySelectorAll('.wl-unit')[at]
const skippedLines = () => [...screen.querySelectorAll('.wl-skipped')]
/** Opens the ⋯ menu of an open exercise and gives its items by label. */
function menuOf(scope) {
  act(() => scope.querySelector('button[title="More"]').click())
  const sheet = useUI.getState().sheets.at(-1)
  const host = mount(sheet.render(() => useUI.getState().closeSheet(sheet.id)))
  return [...host.querySelectorAll('.menu-item')]
}
function skipIn(scope) {
  const item = menuOf(scope).find(el => el.querySelector('.tt').textContent === 'Skip')
  act(() => item.click())
}
const undo = () => act(() => useUI.getState().toastAction.run())

beforeEach(() => {
  vi.useFakeTimers()
  localStorage.clear()
  useUI.getState().stopRest()
  useUI.getState().stopWork()
  useUI.setState({ sheets: [], toastMsg: '', toastAction: null, timer: null, work: null })
})
afterEach(() => {
  mounted.splice(0).forEach(r => { act(() => r.unmount()) })
  document.body.innerHTML = ''
  useUI.getState().stopRest()
  useUI.getState().stopWork()
  vi.clearAllTimers()
  vi.useRealTimers()
})

describe('Skip in the exercise menu', () => {
  it('is near the top, takes one tap, and moves on to the next exercise', () => {
    open([lift('1001'), lift('1002')])
    const items = menuOf(unit(0))
    const at = items.findIndex(el => el.querySelector('.tt').textContent === 'Skip')
    expect(at).toBeGreaterThanOrEqual(0)
    expect(at).toBeLessThan(3)
    act(() => items[at].click())
    expect(A().entries[0].skipped).toBe(true)
    expect(A().entries[0].sets).toHaveLength(3)
    expect(A().cur).toBe(1)
    expect(skippedLines()).toHaveLength(1)
    expect(unit(0).textContent).toContain('Skipped')
    expect(useUI.getState().toastMsg).toMatch(/skipped$/)
  })

  it.each([['a lift', lift], ['a hold', hold], ['cardio', cardio]])('works for %s', (_what, make) => {
    open([make('1001'), lift('1002')])
    skipIn(unit(0))
    expect(A().entries[0].skipped).toBe(true)
    expect(A().cur).toBe(1)
  })

  it('is undone from the toast, back where it was', () => {
    open([lift('1001', [true, false, false]), lift('1002')])
    const before = clone(A().entries)
    skipIn(unit(0))
    undo()
    expect(A().entries).toEqual(before)
    expect(A().cur).toBe(0)
  })

  it('comes back with a tap, its sets as they were, without taking the current exercise', () => {
    open([lift('1001', [true, false, false]), lift('1002')])
    const before = clone(A().entries[0])
    skipIn(unit(0))
    expect(skippedLines()[0].textContent).toContain('1 set')
    act(() => skippedLines()[0].click())
    expect(A().entries[0]).toEqual(before)
    expect(A().cur).toBe(1)
    expect(skippedLines()).toHaveLength(0)
    expect(unit(0).querySelectorAll('.setrow')).toHaveLength(3)
  })

  it('becomes the current one on the way back when nothing else is left', () => {
    open([lift('1001'), lift('1002', [true])], { cur: 0 })
    skipIn(unit(0))
    act(() => skippedLines()[0].click())
    expect(A().cur).toBe(0)
  })

  it('is not there once every set is done, so there is nothing to skip', () => {
    open([lift('1001', [true, true]), lift('1002')])
    expect(menuOf(unit(0)).map(el => el.querySelector('.tt').textContent)).not.toContain('Skip')
  })

  it('waits for a circuit whose clock is running', () => {
    open([lift('1001', [false, false], { sg: 'a' }), lift('1002', [false, false], { sg: 'a' })])
    useCircuit.setState({ run: { unit: [0, 1], ended: false } })
    skipIn(screen.querySelectorAll('.ss-ex')[0])
    act(() => useCircuit.setState({ run: null }))
    expect(A().entries[0]).not.toHaveProperty('skipped')
    expect(useUI.getState().toastMsg).toMatch(/End the circuit/)
  })

  it('leaves a superset to its partner', () => {
    open([lift('1001', [false, false], { sg: 'a' }), lift('1002', [false, false], { sg: 'a' }), lift('1003')])
    skipIn(screen.querySelectorAll('.ss-ex')[0])
    expect(A().cur).toBe(1)
    expect(screen.querySelectorAll('.ss-ex')[0].querySelector('.wl-skipped')).toBeTruthy()
    expect(screen.querySelectorAll('.ss-ex')[1].querySelectorAll('.setrow')).toHaveLength(2)
  })

  it('stops the hold that was running, and nothing writes to it afterwards', () => {
    open([hold('1001'), lift('1002')])
    const write = vi.fn()
    act(() => useUI.getState().startWork(30, 'Hold', write, { idx: 0, i: 0, id: '1001' }))
    skipIn(unit(0))
    expect(useUI.getState().work).toBeNull()
    act(() => vi.advanceTimersByTime(60_000))
    expect(write).not.toHaveBeenCalled()
  })

  it('keeps the rest going into the next exercise, and ends it when nothing is left', () => {
    open([lift('1001', [true, false]), lift('1002')])
    act(() => useUI.getState().startRest(90, 0, { forSet: 0 }))
    const rebook = vi.spyOn(useUI.getState(), 'rebookRest')
    skipIn(unit(0))
    expect(useUI.getState().timer).toBeTruthy()
    expect(rebook).toHaveBeenCalled()          // its alert names the set it leads to now
    skipIn(unit(1))
    expect(useUI.getState().timer).toBeNull()
    expect([...screen.querySelectorAll('.btn.primary')].map(b => b.textContent)).toContain('Finish workout')
  })
})

describe('what asks for the next set', () => {
  it('passes a skipped exercise by', () => {
    const entries = [lift('1001', [true, false], { skipped: true }), lift('1002', [false])]
    const active = { id: 'a', cur: 0, entries }
    expect(nextOpenSet(entries, 0)).toMatchObject({ idx: 1, i: 0 })
    expect(nextSetAfter(active, 0)).toEqual({ idx: 1, i: 0 })
    expect(upcomingSets({ ...clone(DEF), active }).map(x => x.entryIdx)).toEqual([1])
  })

  it('has the other devices told when an exercise is skipped', () => {
    const of = extra => workoutShape({ id: 'a', start: 1, entries: [lift('1001', [false], extra)] })
    expect(of({ skipped: true })).not.toBe(of({}))
  })
})

describe('taking a set off', () => {
  it('counts it as cut, and Undo takes that back', () => {
    open([lift('1001')])
    act(() => { deleteActiveSet(0, 2) })
    expect(A().entries[0].cut).toBe(1)
    undo()
    expect(A().entries[0]).not.toHaveProperty('cut')
    expect(A().entries[0].sets).toHaveLength(3)
  })

  it('leaves a saved workout being edited alone', () => {
    open([lift('1001', [true, true, true])], { editingWorkoutId: 'w1' })
    act(() => { deleteActiveSet(0, 2, { editing: true }) })
    expect(A().entries[0]).not.toHaveProperty('cut')
  })
})
