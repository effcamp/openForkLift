// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { swapActiveWorkoutExercise, swapActiveWorkoutToBackup } from '../sheets.tsx'
import { hasOpenSets } from '@forklift/core/cut-sets'
import { buildCompletedWorkout } from '@forklift/core/finish-workout'
import { nextPrescription } from '@forklift/core/progression'
import { buildSessionEntries } from '@forklift/core/session-start'
import { EXDB } from '@forklift/core/exercises'
import { DEF, useStore } from '../store/useStore.ts'
import { useUI } from '../store/useUI.ts'
import { useCircuit } from '../store/useCircuit.ts'

const clone = value => JSON.parse(JSON.stringify(value))
const ids = EXDB.slice(0, 3).map(exercise => exercise.id)
const mounted = []

function renderTop() {
  const sheet = useUI.getState().sheets.at(-1)
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push(root)
  act(() => root.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
  return host
}

function entry(id, done = false) {
  return {
    id,
    target: { mode: 'reps', sets: 1, reps: 5, weight: 40 },
    sets: [{ w: 40, r: 5, done }]
  }
}

function installActive() {
  const S = clone(DEF)
  S.active = {
    id: 'swap-test', d: '2026-08-27', start: Date.now(), routineId: null,
    name: 'Swap test', bw: null, cur: 1,
    entries: [entry(ids[0]), entry(ids[0]), entry(ids[1])]
  }
  useStore.setState({ S, user: null })
}

function submitSwap(index, exercise, config) {
  swapActiveWorkoutExercise(index)
  const picker = useUI.getState().sheets.at(-1)
  const pickerView = picker.render(picker.close)
  act(() => pickerView.props.onPick(exercise))
  const configSheet = useUI.getState().sheets.at(-1)
  const configView = configSheet.render(configSheet.close)
  act(() => configView.props.onSave(config))
}

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  vi.useFakeTimers()
  localStorage.clear()
  useUI.getState().stopRest()
  useUI.getState().stopWork()
  useUI.setState({ sheets: [], timer: null, work: null })
  installActive()
})

afterEach(() => {
  act(() => { mounted.splice(0).forEach(root => root.unmount()) })
})

describe('active exercise swap sheet flow', () => {
  it('invalidates a timed callback and replaces only the selected duplicate', () => {
    const callback = vi.fn()
    useUI.getState().startWork(5, 'Hold', callback)

    submitSwap(1, EXDB[2], { mode: 'reps', sets: 2, reps: 8, weight: 30, note: 'New target' })
    vi.advanceTimersByTime(10_000)

    const active = useStore.getState().S.active
    expect(useUI.getState().work).toBeNull()
    expect(callback).not.toHaveBeenCalled()
    expect(active.entries.map(value => value.id)).toEqual([ids[0], ids[2], ids[1]])
    expect(active.entries[1].target).toMatchObject({ mode: 'reps', sets: 2, reps: 8, weight: 30, note: 'New target' })
    expect(active.entries[0].sets).toEqual([{ w: 40, r: 5, done: false }])
    expect(active.entries[2].sets).toEqual([{ w: 40, r: 5, done: false }])
    expect(active.cur).toBe(1)
  })
})

// Discord, tharun_01: swapping an exercise while resting took the countdown and its Skip away
// until the next set. The rest is not the swap's business: it keeps running, pointing at its set.
describe('a rest running through a swap', () => {
  it('keeps running when the next exercise is replaced in place', () => {
    useUI.getState().startRest(90, 0, { forSet: 0 })
    submitSwap(1, EXDB[2], { mode: 'reps', sets: 2, reps: 8, weight: 30 })
    const rest = useUI.getState().timer
    expect(rest).not.toBeNull()
    expect(rest.ready).toBeFalsy()
    expect(rest.forIdx).toBe(0)
    expect(rest.forSet).toBe(0)
  })

  it('follows its set when the replacement is inserted before it', () => {
    const S = useStore.getState().S
    useStore.setState({ S: { ...S, active: { ...S.active, entries: [entry(ids[0], true), entry(ids[1], true), entry(ids[2])] } } })
    useUI.getState().startRest(90, 1, { forSet: 0 })
    submitSwap(0, EXDB[2], { mode: 'reps', sets: 1, reps: 8, weight: 30 })
    const confirm = useUI.getState().sheets.at(-1)
    act(() => confirm.render(confirm.close).props.onConfirm())
    expect(useStore.getState().S.active.entries.map(e => e.id)).toEqual([ids[0], ids[2], ids[1], ids[2]])
    const rest = useUI.getState().timer
    expect(rest).not.toBeNull()
    expect(rest.forIdx).toBe(2)
    expect(rest.forSet).toBe(0)
  })
})

// Bug bash 2026-12-22: machine taken after the first set. The two sets left were counted as missed, and
// after three such workouts the weight came down.
describe('swapping after a logged set', () => {
  const cfg = { id: ids[0], mode: 'reps', sets: 3, reps: 5, weight: 40, inc: 2.5, prog: 'linear' }
  const routine = { id: 'push', name: 'Push', ex: [cfg] }
  const start = () => {
    const S = clone(DEF)
    S.routines = [routine]
    S.active = {
      id: 'swap-cut', d: '2026-08-27', start: Date.now(), routineIds: ['push'], name: 'Push', bw: null, cur: 0,
      entries: buildSessionEntries(S, routine),
    }
    const row = S.active.entries[0].sets.findIndex(s => !s.phase)
    S.active.entries[0].sets[row].done = true
    useStore.setState({ S, user: null })
  }
  const swapConfirmed = () => {
    submitSwap(0, EXDB[2], { mode: 'reps', sets: 1, reps: 12, weight: 10 })
    const confirm = useUI.getState().sheets.at(-1)
    act(() => confirm.render(confirm.close).props.onConfirm())
  }

  it('leaves nothing of it to do, and the next workout asks for the same again', () => {
    start()
    swapConfirmed()
    const { S } = useStore.getState()
    expect(S.active.entries.map(hasOpenSets)).toEqual([false, true])
    const saved = buildCompletedWorkout(S.active, { end: Date.now() })
    const after = nextPrescription({ ...S, workouts: [saved] }, cfg, routine)
    expect(after.kind).toBe('hold')
    expect(after.weight).toBe(40)
  })

  it('ends the pause before the other side of a set that is cut', () => {
    start()
    useUI.getState().startRest(20, 0, { kind: 'switch', forSet: 1 })
    swapConfirmed()
    expect(useUI.getState().timer).toBeNull()
  })
})

// A slot of a routine kept out of progression (rehab, deload) stays out when it is swapped,
// whether the replacement takes its place or, beside logged sets, goes in after it.
describe('swapping an exercise kept out of progression', () => {
  const install = done => {
    const S = clone(DEF)
    S.routines = [{ id: 'rehab', name: 'Rehab', excludeFromProgression: true, ex: [] }]
    S.active = {
      id: 'swap-noprog', d: '2026-08-27', start: Date.now(), routineIds: ['rehab'], name: 'Rehab', bw: null, cur: 0,
      entries: [{ ...entry(ids[0], done), rid: 'rehab', noProg: true }],
    }
    useStore.setState({ S, user: null })
  }

  it('keeps it out when the replacement takes the slot', () => {
    install(false)
    submitSwap(0, EXDB[2], { mode: 'reps', sets: 1, reps: 12, weight: 10 })
    const [swapped] = useStore.getState().S.active.entries
    expect(swapped).toMatchObject({ id: ids[2], rid: 'rehab', noProg: true })
    expect(swapped.plan.kind).toBe('off')
  })

  it('keeps it out when the replacement goes in after logged sets', () => {
    install(true)
    submitSwap(0, EXDB[2], { mode: 'reps', sets: 1, reps: 12, weight: 10 })
    const confirm = useUI.getState().sheets.at(-1)
    act(() => confirm.render(confirm.close).props.onConfirm())
    const entries = useStore.getState().S.active.entries
    expect(entries.map(e => e.id)).toEqual([ids[0], ids[2]])
    expect(entries[1]).toMatchObject({ rid: 'rehab', noProg: true })
    expect(entries[1].plan.kind).toBe('off')
  })
})

// QA 1.3.9: the swap borrowed the routine editor's words — "Add exercise" over the picker and
// "Add to routine" on the confirm — while it changes only today's session.
describe('swap wording', () => {
  it('titles the picker as a swap and confirms into this workout', () => {
    swapActiveWorkoutExercise(1)
    const picker = useUI.getState().sheets.at(-1)
    const pickerView = picker.render(picker.close)
    expect(pickerView.props.title).toBe('Swap exercise')
    act(() => pickerView.props.onPick(EXDB[2]))
    const configSheet = useUI.getState().sheets.at(-1)
    const configView = configSheet.render(configSheet.close)
    expect(configView.props.saveLabel).toBe('Use in this workout')
  })

  it('renders the swap icon on exercise card action buttons (#561)', () => {
    swapActiveWorkoutExercise(1)
    const host = renderTop()
    const icon = host.querySelector('.list .item .iconbtn.chev svg')
    expect(icon).not.toBeNull()
    expect(icon?.getAttribute('data-icon')).toBe('swap')
  })
})

// Left over from #524: the clock went on with a station that was no longer there.
describe('an exercise in a running circuit', () => {
  const run = ended => useCircuit.setState({ run: { wid: 'swap-test', unit: [0, 1], ended } })
  const swaps = [
    ['picked', () => swapActiveWorkoutExercise(1)],
    ['a planned backup', () => swapActiveWorkoutToBackup(1, ids[2])],
  ]
  afterEach(() => useCircuit.setState({ run: null }))

  it.each(swaps)('is not swapped, and says why: %s', (_, swap) => {
    run(false)
    const before = clone(useStore.getState().S.active)
    swap()
    expect(useUI.getState().sheets).toHaveLength(0)
    expect(useStore.getState().S.active).toEqual(before)
    expect(useUI.getState().toastMsg).toBe('End the circuit first, then swap it.')
  })

  it('is once the circuit has ended, and one outside it is all along', () => {
    run(false)
    swapActiveWorkoutToBackup(2, ids[2])
    expect(useStore.getState().S.active.entries[2].id).toBe(ids[2])
    run(true)
    swapActiveWorkoutToBackup(1, ids[2])
    expect(useStore.getState().S.active.entries[1].id).toBe(ids[2])
  })
})
