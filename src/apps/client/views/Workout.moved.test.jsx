// @vitest-environment happy-dom
// An exercise that was moved keeps what is its own (#573): its slot in the routine, and the sets a running clock logs.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import CircuitPlayer from '../components/CircuitPlayer.tsx'
import { buildCombinedEntries } from '../lib/session-merge.ts'
import { swapActiveWorkoutToBackup } from '../sheets.tsx'
import { restoreCircuit, useCircuit } from '../store/useCircuit.ts'
import { DEF, useStore } from '../store/useStore.ts'
import { useUI } from '../store/useUI.ts'
import { askMarkAllDone } from './workout/screen/finish.ts'
import { LadderNext } from './workout/LadderNext.tsx'
import { deleteActiveSet, removeActiveExercise } from './workout/screen/rows.ts'
import Workout from './Workout.tsx'

vi.mock('../lib/sound.ts', () => ({ prepareAudio: vi.fn(), beep: vi.fn(), chime: vi.fn(), vibrate: vi.fn(), alertBuzz: vi.fn(), unlock: vi.fn() }))
vi.mock('../lib/api.ts', () => ({ api: vi.fn(() => Promise.resolve({})) }))
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const [BENCH, ROWS, FACES, CRUNCH] = ['0025', '1323', '3697', '0175']
const clone = value => JSON.parse(JSON.stringify(value))
const lift = (id, extra = {}) => ({ id, mode: 'reps', sets: 2, reps: 5, weight: 40, prog: 'off', ...extra })
const A = () => useStore.getState().S.active
const order = () => A().entries.map(e => e.id)
const done = id => A().entries.filter(e => e.id === id).map(e => e.sets.filter(s => s.done).length)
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
function open(ex, active = {}) {
  const S = clone(DEF)
  S.routines = [{ id: 'A', name: 'Pull', ex }]
  const { entries } = buildCombinedEntries(S, 'A')
  S.active = { id: 'moved-test', d: '2026-08-11', start: Date.now(), routineIds: ['A'], routineId: 'A', name: 'Pull', bw: null, cur: 0, entries: clone(entries), ...active }
  useStore.setState({ S, user: null })
  screen = mount(<MemoryRouter><Workout /></MemoryRouter>)
}
const tap = el => { act(() => el.click()) }
function topSheet() {
  const sheet = useUI.getState().sheets.at(-1)
  const host = mount(sheet.render(() => useUI.getState().closeSheet(sheet.id)))
  host.querySelectorAll('.menu-more').forEach(tap)
  return host
}
/** The ⋯ menu's lines of exercise `idx`, by label. */
function menuOf(idx) {
  const unit = [...screen.querySelectorAll('.wl-unit')].find(u => u.dataset.unitKey.split('-').includes(String(idx)))
  const folded = unit.querySelector('button.wl-summary')
  if (folded) tap(folded)
  const block = unit.querySelector(`.ss-ex[data-exidx="${idx}"]`) ?? unit
  tap(block.querySelector('.exhd button[title="More"]'))
  return Object.fromEntries([...topSheet().querySelectorAll('.menu-item')].map(el => [el.querySelector('.tt').textContent, el]))
}
const grip = at => screen.querySelectorAll('[data-reorder-handle]')[at]
const key = (el, k) => { act(() => { el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true })) }) }

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(1_000_000_000)
  localStorage.clear()
  useCircuit.getState().reset()
  useUI.setState({ sheets: [], toastMsg: '', toastAction: null, timer: null, work: null })
})
afterEach(() => {
  mounted.splice(0).forEach(r => { act(() => r.unmount()) })
  document.body.innerHTML = ''
  useCircuit.getState().reset()
  useUI.getState().stopRest()
  vi.clearAllTimers()
  vi.useRealTimers()
})

describe('the same exercise twice in a routine', () => {
  it('has "Update routine" write to the slot it came from after a move', () => {
    open([lift(ROWS, { note: 'First' }), lift(BENCH), lift(ROWS, { note: 'Last' })])
    tap(menuOf(2)['Move up'])
    tap(menuOf(1)['Move up'])
    expect(order()).toEqual([ROWS, ROWS, BENCH])
    // Moved, and nothing else changed: there is nothing to write.
    expect(menuOf(0)['Update routine']).toBeUndefined()
    expect(menuOf(1)['Update routine']).toBeUndefined()

    act(() => useStore.getState().update(s => { s.active.entries[0].target.note = 'Slow' }))
    tap(menuOf(0)['Update routine'])
    tap([...topSheet().querySelectorAll('button')].find(b => b.textContent === 'Update routine'))
    expect(useStore.getState().S.routines[0].ex.map(e => e.note)).toEqual(['First', undefined, 'Slow'])
  })

  it('is not taken for the one that was swapped in for another exercise', () => {
    open([lift(BENCH, { note: 'Pause' }), lift(ROWS, { note: 'Mine' })])
    act(() => swapActiveWorkoutToBackup(0, ROWS))
    expect(order()).toEqual([ROWS, ROWS])
    expect(menuOf(0)['Update routine']).toBeUndefined()
    act(() => useStore.getState().update(s => { s.active.entries[1].target.note = 'New' }))
    expect(menuOf(1)['Update routine']).toBeDefined()
  })
})

it('has the next rung of a ladder swapped in where the exercise came from', () => {
  open([lift(ROWS), lift(BENCH), lift(ROWS)])
  tap(menuOf(2)['Move up'])
  tap(menuOf(1)['Move up'])
  tap(mount(<LadderNext entry={A().entries[0]} idx={0} next={FACES} />).querySelector('button'))
  expect(useStore.getState().S.routines[0].ex.map(e => e.id)).toEqual([ROWS, BENCH, FACES])
  // The other one is still found, now that the routine has it once.
  tap(mount(<LadderNext entry={A().entries[1]} idx={1} next={CRUNCH} />).querySelector('button'))
  expect(useStore.getState().S.routines[0].ex.map(e => e.id)).toEqual([CRUNCH, BENCH, FACES])
})

it('gets a deleted set back after it moved past another of the same', () => {
  open([lift(ROWS, { sets: 3 }), lift(ROWS, { reps: 9 })])
  act(() => { deleteActiveSet(0, 0) })
  const undo = useUI.getState().toastAction
  tap(menuOf(0)['Move down'])
  act(() => undo.run())
  expect(A().entries.map(e => e.sets.map(s => s.r))).toEqual([[9, 9], [5, 5, 5]])
})

describe('while a superset’s clock runs', () => {
  const sgCircuit = { mode: 'circuit', rounds: 2, gap: 0 }
  const clocked = id => lift(id, { sg: 'g', sgCircuit })
  // The clock is on its first station, and its screen put away.
  function run(ex, at) {
    open(ex)
    act(() => {
      useCircuit.getState().openAt(at)
      useCircuit.getState().start()
      useCircuit.getState().close()
      vi.advanceTimersByTime(11_000)
    })
  }
  const station = () => act(() => { vi.advanceTimersByTime(5000); useCircuit.getState().done() })

  it('logs to its own exercises after one was moved behind them', () => {
    run([lift(ROWS), clocked(FACES), clocked(CRUNCH)], 1)
    station()
    expect(done(FACES)).toEqual([1])
    key(grip(0), 'ArrowDown')
    expect(order()).toEqual([FACES, CRUNCH, ROWS])
    station()
    expect([done(ROWS), done(FACES), done(CRUNCH)]).toEqual([[0], [1], [1]])
    expect(A().entries[A().cur].id).toBe(FACES)
    station()
    station()
    expect([done(ROWS), done(FACES), done(CRUNCH)]).toEqual([[0], [2], [2]])
    // The rows left over are taken off the circuit's exercises only.
    expect(A().entries[2].sets).toHaveLength(2)
    expect(A().circuits).toHaveLength(1)
  })

  it('logs to its own exercises after a reload too', () => {
    run([lift(ROWS), clocked(FACES), clocked(CRUNCH)], 1)
    tap(menuOf(0)['Move down'])
    useCircuit.setState({ run: null })
    act(() => { restoreCircuit() })
    station()
    expect([done(ROWS), done(FACES)]).toEqual([[0], [1]])
  })

  it('logs to its own exercises after another was removed, or one took its place behind it', () => {
    run([lift(ROWS), lift(BENCH), clocked(FACES), clocked(CRUNCH)], 2)
    act(() => removeActiveExercise(0))
    station()
    expect([done(BENCH), done(FACES), done(CRUNCH)]).toEqual([[0], [1], [0]])
    act(() => useStore.getState().update(s => { s.active.entries[0].sets[0].done = true }))
    act(() => swapActiveWorkoutToBackup(0, ROWS))
    tap([...topSheet().querySelectorAll('button')].find(b => b.textContent === 'Continue'))
    expect(order()).toEqual([BENCH, ROWS, FACES, CRUNCH])
    station()
    expect([done(BENCH), done(ROWS), done(FACES), done(CRUNCH)]).toEqual([[1], [0], [1], [1]])
  })

  it('has each station’s next step written to its own slot', () => {
    const once = { mode: 'circuit', rounds: 1, gap: 0 }
    const at = (id, reps) => lift(id, { weight: 0, reps, sg: 'g', sgCircuit: once })
    run([lift(BENCH), at(CRUNCH, 5), at(FACES, 7), at(CRUNCH, 9)], 1)
    tap(menuOf(0)['Move down'])
    for (let i = 0; i < 3; i++) station()
    const player = mount(<MemoryRouter><CircuitPlayer /></MemoryRouter>)
    act(() => useCircuit.setState({ open: true }))
    tap([...player.querySelectorAll('button')].find(b => b.textContent === 'Use these next time'))
    expect(useStore.getState().S.routines[0].ex.map(e => e.reps)).toEqual([5, 6, 8, 10])
  })

  it('keeps its own exercises until it has ended', () => {
    run([lift(ROWS), clocked(FACES), clocked(CRUNCH)], 1)
    tap(menuOf(1)['Remove exercise'])
    expect(useUI.getState().toastMsg).toBe('End the circuit first, then remove it.')
    expect(order()).toEqual([ROWS, FACES, CRUNCH])
  })

  it('is not undone by "Tick every set" once an exercise was moved', () => {
    run([lift(ROWS), clocked(FACES), clocked(CRUNCH)], 1)
    act(() => askMarkAllDone({ current: { marks: [] } }))
    tap([...topSheet().querySelectorAll('button')].find(b => b.textContent === 'Tick them all'))
    const undo = useUI.getState().toastAction
    act(() => useUI.setState({ sheets: [] }))
    tap(menuOf(0)['Move down'])
    act(() => undo.run())
    expect(order()).toEqual([FACES, CRUNCH, ROWS])
    expect(useUI.getState().toastMsg).toBe('The workout moved on meanwhile, so it stays as it is.')
  })

  it('keeps its result when one of its exercises goes while it asks for the last reps', () => {
    const sgCircuit = { mode: 'amrap', cap: 60 }
    open([lift(ROWS), lift(FACES, { sg: 'g', sgCircuit }), lift(CRUNCH, { sg: 'g', sgCircuit })])
    act(() => {
      useCircuit.getState().openAt(1)
      useCircuit.getState().start()
      vi.advanceTimersByTime(80_000)
    })
    expect(useCircuit.getState().ask).not.toBeNull()
    act(() => removeActiveExercise(1))
    expect(useCircuit.getState().ask).toBeNull()
    expect(A().circuits).toHaveLength(1)
    expect(order()).toEqual([ROWS, CRUNCH])
  })

  it('asks for the last reps of its own exercise', () => {
    open([lift(ROWS), lift(FACES, { sg: 'g', sgCircuit: { mode: 'amrap', cap: 60 } }), lift(CRUNCH, { sg: 'g', sgCircuit: { mode: 'amrap', cap: 60 } })])
    act(() => {
      useCircuit.getState().openAt(1)
      useCircuit.getState().start()
      vi.advanceTimersByTime(80_000)
      useCircuit.getState().close()
    })
    expect(useCircuit.getState().ask).toEqual({ m: 0 })
    tap(menuOf(0)['Move down'])
    act(() => useCircuit.getState().finish(3))
    expect(A().entries.map(e => [e.id, e.sets.filter(s => s.done).map(s => s.r)])).toEqual([[FACES, [3]], [CRUNCH, []], [ROWS, []]])
  })

  it('logs to its own exercises after two of them changed places', () => {
    run([clocked(FACES), clocked(CRUNCH), clocked(ROWS)], 0)
    tap(menuOf(1)['Move down'])
    expect(order()).toEqual([FACES, ROWS, CRUNCH])
    station()
    station()
    expect([done(FACES), done(CRUNCH), done(ROWS)]).toEqual([[1], [1], [0]])
  })
})
