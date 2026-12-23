// @vitest-environment happy-dom
// Putting an exercise with any other one or superset during a workout, and taking any member out (#568).
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { upcomingSets } from '../lib/live-activity.ts'
import { nextSetAfter } from '../lib/rest-next.ts'
import { nextOpenSet } from '../lib/workout-keys.ts'
import { useCircuit } from '../store/useCircuit.ts'
import { DEF, useStore } from '../store/useStore.ts'
import { useUI } from '../store/useUI.ts'
import Workout from './Workout.tsx'

vi.mock('../lib/sound.ts', () => ({ prepareAudio: vi.fn(), beep: vi.fn(), vibrate: vi.fn(), alertBuzz: vi.fn(), unlock: vi.fn() }))
vi.mock('../lib/api.ts', () => ({ api: vi.fn(() => Promise.resolve({})) }))
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const clone = value => JSON.parse(JSON.stringify(value))
const lift = (id, done = [false, false, false], sg, group = {}) => ({
  id,
  target: { mode: 'reps', sets: done.length, reps: 5, ...(sg ? { sg, ...group } : {}) },
  sets: done.map((d, i) => ({ w: 40, r: 5, done: d, ...(d ? { at: 1000 + i } : {}) })),
  ...(sg ? { sg } : {})
})
const OLD = { sgName: 'Rows and calves', sgRest: 60 }
const FACE = { sgName: 'Face and abs', sgRest: 75 }
const [ROWS, CALVES, FACES, CRUNCH] = ['1323', '1050', '3697', '0175']

const A = () => useStore.getState().S.active
const units = () => [...screen.querySelectorAll('.wl-unit')].map(u => u.dataset.unitKey.split('-').map(i => A().entries[i].id).join('+'))
const current = () => A().entries[A().cur].id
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
  S.active = { id: 'ss-test', d: '2026-08-11', start: Date.now(), routineId: null, name: 'Pull', bw: null, cur, entries, ...extra }
  useStore.setState({ S, user: null })
  screen = mount(<MemoryRouter><Workout /></MemoryRouter>)
}
/** The items of the sheet on top, by label. */
function topSheet() {
  const sheet = useUI.getState().sheets.at(-1)
  const host = mount(sheet.render(() => useUI.getState().closeSheet(sheet.id)))
  return Object.fromEntries([...host.querySelectorAll('.menu-item')].map(el => [el.querySelector('.tt').textContent, el]))
}
/** Opens the ⋯ menu of an exercise, whose unit is unfolded first. */
function menuOf(id) {
  const idx = A().entries.findIndex(e => e.id === id)
  const unit = [...screen.querySelectorAll('.wl-unit')].find(u => u.dataset.unitKey.split('-').includes(String(idx)))
  const line = unit.querySelector('button.wl-summary')
  if (line) act(() => line.click())
  const block = unit.querySelector(`.ss-ex[data-exidx="${idx}"]`) ?? unit
  act(() => block.querySelector('.exhd button[title="More"]').click())
  return topSheet()
}
const tap = el => { act(() => el.click()) }
const tick = (id, i) => {
  const idx = A().entries.findIndex(e => e.id === id)
  const unit = [...screen.querySelectorAll('.wl-unit')].find(u => u.dataset.unitKey.split('-').includes(String(idx)))
  const block = unit.querySelector(`.ss-ex[data-exidx="${idx}"]`) ?? unit
  tap(block.querySelectorAll('[role="checkbox"]')[i])
}

beforeEach(() => {
  vi.useFakeTimers()
  localStorage.clear()
  useUI.getState().stopRest()
  useUI.getState().stopWork()
  useUI.setState({ sheets: [], toastMsg: '', toastAction: null, timer: null, work: null })
  useCircuit.setState({ run: null })
})
afterEach(() => {
  mounted.splice(0).forEach(r => { act(() => r.unmount()) })
  document.body.innerHTML = ''
  useUI.getState().stopRest()
  useUI.getState().stopWork()
  vi.clearAllTimers()
  vi.useRealTimers()
})

describe('Superset with…', () => {
  it('does the case of #568: split up, rows done, then the calf raises go with the next superset', () => {
    open([lift(ROWS, [false, false], 'a', OLD), lift(CALVES, [false, false], 'a', OLD), lift(FACES, [false, false], 'b', FACE), lift(CRUNCH, [false, false], 'b', FACE)])
    tap(menuOf(CALVES)['Take out of superset'])
    expect(units()).toEqual([ROWS, CALVES, `${FACES}+${CRUNCH}`])
    tick(ROWS, 0)
    tick(ROWS, 1)
    expect(current()).toBe(CALVES)
    const rest = useUI.getState().timer
    expect(rest.forIdx).toBe(0)

    tap(menuOf(CALVES)['Superset with…'])
    const others = topSheet()
    // The rows are done, so they are no partner any more.
    expect(Object.keys(others)).toEqual(['Cable Kneeling Rear Delt Row (With Rope) (Male) + Cable Kneeling Crunch'])
    expect(Object.values(others)[0].textContent).toContain('Face and abs · 0 / 4 sets')
    tap(Object.values(others)[0])
    expect(units()).toEqual([ROWS, `${FACES}+${CRUNCH}+${CALVES}`])
    expect(screen.querySelector('.ss-hd').textContent).toBe('Face and abs · back-to-back, 1:15 rest after each round')
    expect(current()).toBe(FACES)
    expect(useUI.getState().timer).toMatchObject({ forIdx: 0, endsAt: rest.endsAt })

    for (const id of [FACES, CRUNCH]) tick(id, 0)
    expect(useUI.getState().timer).toBeNull()
    tick(CALVES, 0)
    expect(useUI.getState().timer).toMatchObject({ total: 75, forIdx: 3 })
    expect(current()).toBe(FACES)
  })

  it('goes on in the middle of a round, and the lock screen and the keys agree', () => {
    open([lift(CALVES, [true, false, false]), lift(FACES, [true, true, false], 'b'), lift(CRUNCH, [true, false, false], 'b')])
    A().entries[1].sets[1].at = 5000
    tap(menuOf(CALVES)['Superset with…'])
    tap(Object.values(topSheet())[0])
    expect(current()).toBe(CRUNCH)
    const order = upcomingSets(useStore.getState().S).map(s => A().entries[s.entryIdx].id)
    expect(order).toEqual([CRUNCH, CALVES, FACES, CRUNCH, CALVES])
    const next = nextOpenSet(A().entries, A().cur)
    expect(A().entries[next.idx].id).toBe(CRUNCH)
    // The rest of the one that joined leads to who is next, not to the first of the superset.
    expect(nextSetAfter(A(), 2).idx).toBe(A().cur)
  })

  it('is not there without a partner, and not for an exercise that is done', () => {
    open([lift(ROWS), lift(CALVES, [true, true])])
    expect(menuOf(ROWS)['Superset with…']).toBeUndefined()
    expect(menuOf(CALVES)['Superset with…']).toBeUndefined()
  })

  it('stays away from skipped exercises, and leaves them where they are', () => {
    open([lift(ROWS), { ...lift(CALVES), skipped: true }, lift(FACES)])
    tap(menuOf(ROWS)['Superset with…'])
    const others = topSheet()
    expect(Object.keys(others)).toHaveLength(1)
    tap(Object.values(others)[0])
    expect(units()).toEqual([CALVES, `${FACES}+${ROWS}`])
    expect(A().entries[0].skipped).toBe(true)
  })

  it('keeps the optional set of an easy session', () => {
    const optional = { at: 0, sets: [{ w: 60, r: 5, done: false }] }
    open([{ ...lift(ROWS), easy: true, optional }, lift(FACES)], { easy: true })
    tap(menuOf(ROWS)['Superset with…'])
    tap(Object.values(topSheet())[0])
    expect(A().entries[1]).toMatchObject({ id: ROWS, easy: true, optional })
  })

  it('links a saved workout that is edited, whose sets are all done', () => {
    open([lift(ROWS, [true]), lift(CALVES, [true]), lift(FACES, [true])], { editingWorkoutId: 'w' })
    tap(menuOf(ROWS)['Superset with…'])
    tap(Object.values(topSheet())[1])
    expect(units()).toEqual([CALVES, `${FACES}+${ROWS}`])
  })
})

describe('Take out of superset', () => {
  it.each([[FACES, [FACES, `${CRUNCH}+${CALVES}`]], [CRUNCH, [`${FACES}+${CALVES}`, CRUNCH]], [CALVES, [`${FACES}+${CRUNCH}`, CALVES]]])(
    'lets %s leave a group of three',
    (id, left) => {
      open([lift(FACES, [false], 'b'), lift(CRUNCH, [false], 'b'), lift(CALVES, [false], 'b')])
      tap(menuOf(id)['Take out of superset'])
      expect(units()).toEqual(left)
    }
  )

  it('is only there in a superset, and says why it can’t be tapped', () => {
    open([lift(ROWS), lift(FACES, [false], 'b'), lift(CRUNCH, [false], 'b')])
    expect(menuOf(ROWS)['Take out of superset']).toBeUndefined()
    act(() => useUI.setState({ work: { left: 10, total: 10, endsAt: Date.now() + 10_000 } }))
    const item = menuOf(FACES)['Take out of superset']
    expect(item.textContent).toContain('Not while a timed set runs')
    tap(item)
    expect(A().entries[1].sg).toBe('b')
  })

  it('ends a clock that ran out and still asks for its last reps, before anything moves', () => {
    const sgCircuit = { mode: 'amrap', sec: 60 }
    open([lift(ROWS), lift(CALVES), lift(FACES, [true, false], 'b', { sgCircuit }), lift(CRUNCH, [false], 'b', { sgCircuit })])
    const seen = vi.fn(() => expect(A().entries.map(e => e.id)).toEqual([ROWS, CALVES, FACES, CRUNCH]))
    const { finish } = useCircuit.getState()
    const run = { sg: 'b', wid: 'ss-test', unit: [2, 3], stations: [], ended: 'time' }
    useCircuit.setState({ run, ask: { m: 0 }, finish: n => { seen(n); useCircuit.setState({ ask: null }) } })
    expect(menuOf(FACES)['Take out of superset'].textContent).toContain('Not once its clock has run')
    act(() => useUI.setState({ sheets: [] }))
    tap(menuOf(ROWS)['Superset with…'])
    tap(Object.values(topSheet())[0])
    expect(seen).toHaveBeenCalledWith(0)
    expect(units()).toEqual([`${CALVES}+${ROWS}`, `${FACES}+${CRUNCH}`])
    useCircuit.setState({ finish })
  })

  it('stops the count-in of a hold that is no longer next', () => {
    open([lift(FACES, [false], 'b'), lift(CRUNCH, [false], 'b')], { cur: 1 })
    act(() => useUI.setState({ countIn: { owner: { idx: 1, i: 0, id: CRUNCH, plan: 30 }, total: 3, left: 3, endsAt: Date.now() + 3000, paused: true } }))
    tap(menuOf(CRUNCH)['Take out of superset'])
    expect(useUI.getState().countIn).toBeNull()
    expect(current()).toBe(FACES)
  })

  it('waits for a clock that runs, and leaves a superset alone whose clock has run', () => {
    const sgCircuit = { mode: 'emom', every: 60, count: 5 }
    open([lift(ROWS), lift(CALVES), lift(FACES, [false], 'b', { sgCircuit }), lift(CRUNCH, [false], 'b', { sgCircuit })])
    useCircuit.setState({ run: { sg: 'b', wid: 'ss-test', unit: [2, 3], stations: [], ended: null } })
    expect(menuOf(ROWS)['Superset with…'].textContent).toContain('Not while the clock runs')
    act(() => {
      useCircuit.setState({ run: null })
      useStore.getState().update(s => { s.active.circuits = [{ sg: 'b' }] })
    })
    tap(menuOf(ROWS)['Superset with…'])
    expect(Object.keys(topSheet())).toHaveLength(1)
    expect(menuOf(FACES)['Take out of superset'].textContent).toContain('Not once its clock has run')
  })
})
