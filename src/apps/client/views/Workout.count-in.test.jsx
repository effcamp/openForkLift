// @vitest-environment happy-dom
// The countdown before a timed set (#630), on the real workout screen and store: a tap on play counts in, then the hold
// starts, with holds that start by themselves on or off. Its length is Settings' or the exercise's own and never makes a
// hold start. What happens to a set while it counts in: ticked, edited, moved, removed, tapped again, the screen left, the
// phone locked. MOBILE is on for the alerts the phone books, the native side mocked at lib/rest-alert.ts.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/sound.ts', () => ({ prepareAudio: vi.fn(), beep: vi.fn(), chime: vi.fn(), vibrate: vi.fn(), alertBuzz: vi.fn(), unlock: vi.fn() }))
vi.mock('../lib/api.ts', () => ({ api: vi.fn(() => Promise.resolve({})), appBase: () => '/' }))
vi.mock('../lib/mobile.ts', async importOriginal => ({ ...(await importOriginal()), MOBILE: true }))
const phone = vi.hoisted(() => ({ booked: null }))
vi.mock('../lib/rest-alert.ts', () => ({
  armRestAlert: vi.fn((at, opts) => { phone.booked = { at, title: opts.title, cues: opts.cues ?? [] }; return Promise.resolve(true) }),
  holdRestAlert: vi.fn(() => { phone.booked = null }),
  disarmRestAlert: vi.fn(() => { phone.booked = null }),
  bindNativeRest: vi.fn(), toneNative: vi.fn(() => Promise.resolve(true)), buzzAsAlarm: vi.fn(() => Promise.resolve(true)),
}))

import Workout from './Workout.tsx'
import { DEF, useStore } from '../store/useStore.ts'
import { useUI } from '../store/useUI.ts'
import { copyActiveSet, deleteActiveSet, removeActiveExercise } from './workout/screen/rows.ts'
import { skipExercise } from './workout/screen/skip-exercise.ts'
import { addWarmup, removeSet } from './workout/screen/entry-edits.ts'
import { togglePause } from './workout/screen/session-menu.ts'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
// act() with nothing to await.
const run = fn => { act(() => { fn() }) }
const clone = value => JSON.parse(JSON.stringify(value))
const hang = (secs = [20, 20], target = {}, extra = {}) => ({ id: '1001', target: { mode: 'time', sets: secs.length, sec: 20, restSec: 60, ...target }, sets: secs.map(sec => ({ sec, w: 0, done: false })), ...extra })
const dips = (n = 2, extra = {}) => ({ id: '0025', target: { mode: 'reps', sets: n, reps: 8, restSec: 60 }, sets: Array.from({ length: n }, () => ({ w: 60, r: 8, done: false })), ...extra })
const superset = (target = {}) => [dips(2, { sg: 'a' }), hang([20, 20], target, { sg: 'a' })]

let root, container
function open(entries, over = {}) {
  const S = { ...clone(DEF), sound: true, ...over }
  S.active = { id: 'count-in', d: '2026-12-26', start: Date.now(), routineId: null, name: 'Hangs', bw: null, cur: 0, entries }
  useStore.setState({ S, user: null })
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  run(() => root.render(<MemoryRouter><Workout /></MemoryRouter>))
}
const ui = () => useUI.getState()
const sets = (idx = 0) => useStore.getState().S.active.entries[idx].sets
const play = (n = 0) => container.querySelectorAll('button.setgo')[n]
const tap = el => run(() => el.click())
const tick = n => tap(container.querySelectorAll('.setrow .chk')[n])
const wait = ms => run(() => { vi.advanceTimersByTime(ms) })
const idle = () => expect([ui().countIn, ui().work]).toEqual([null, null])

beforeEach(() => {
  vi.useFakeTimers()
  localStorage.clear()
  phone.booked = null
  useUI.setState({ sheets: [], toastMsg: '', toastAction: null, timer: null, work: null, countIn: null })
  root = container = null
})
afterEach(() => {
  if (root) run(() => root.unmount())
  container?.remove()
  ui().stopCountIn(); ui().stopRest(); ui().stopWork()
  vi.clearAllTimers()
  vi.useRealTimers()
})

describe('a tap on play', () => {
  it('counts in for three seconds, then the hold starts, and its seconds are the hold’s alone', () => {
    open([hang()])
    tap(play())
    expect(ui().countIn).toMatchObject({ left: 3, total: 3, byHand: true, owner: { idx: 0, i: 0 } })
    expect(ui().work).toBeNull()
    wait(3000)
    expect(ui().work).toMatchObject({ total: 20, left: 20 })
    expect(ui().work.auto).toBeFalsy()
    wait(20_000)
    expect(sets()[0]).toMatchObject({ done: true, sec: 20 })
    // The next one waits for play, as always.
    wait(60_000)
    expect(ui().timer).toMatchObject({ ready: true })
    idle()
  })

  it('goes by the length in Settings, or the exercise’s own before it', () => {
    open([hang()], { countInSec: 10 })
    tap(play())
    expect(ui().countIn.total).toBe(10)
    run(() => { ui().stopCountIn(); useStore.getState().update(s => { s.active.entries[0].target.countInSec = 5 }) })
    tap(play())
    expect(ui().countIn.total).toBe(5)
  })

  it('starts at once with the countdown off', () => {
    open([hang()], { countInSec: 0 })
    tap(play())
    expect(ui().countIn).toBeNull()
    expect(ui().work).toMatchObject({ total: 20 })
  })

  it('ends the rest that ran, and Cancel leaves the set as it was', () => {
    open([hang()])
    run(() => ui().startRest(60, 0))
    tap(play())
    expect(ui().timer).toBeNull()
    run(() => ui().stopCountIn())
    wait(10_000)
    idle()
    expect(sets()[0]).toEqual({ sec: 20, w: 0, done: false })
  })

  it('Go now starts the hold; a pause of the workout holds the count-in until it goes on', () => {
    open([hang()], { countInSec: 10 })
    tap(play())
    wait(2000)
    run(() => togglePause())
    wait(60_000)
    expect(ui().countIn).toMatchObject({ paused: true, left: 8 })
    run(() => togglePause())
    run(() => ui().goNow())
    expect(ui().work).toMatchObject({ left: 20 })
  })

  it('a second tap changes nothing, and play on another set counts in for that one', () => {
    open([hang()], { countInSec: 5 })
    tap(play(0))
    wait(2000)
    expect(play(0).disabled).toBe(true)
    tap(play(0))
    expect(ui().countIn).toMatchObject({ left: 3 })
    tap(play(1))
    expect(ui().countIn).toMatchObject({ left: 5, owner: { i: 1 } })
  })
})

describe('a superset of a reps exercise and a hold', () => {
  it('with starting by itself off, ticking the reps starts nothing, whatever the length of the countdown', () => {
    for (const [profile, own] of [[3], [15], [3, 10], [0, 5]]) {
      open(superset(own ? { countInSec: own } : {}), { countInSec: profile })
      tick(0)
      expect(sets(0)[0].done).toBe(true)
      wait(120_000)
      idle()
      // Play, then the count-in, then the hold.
      tap(play(0))
      expect(ui().countIn).toMatchObject({ total: own ?? profile, owner: { idx: 1, i: 0 } })
      wait((own ?? profile) * 1000)
      expect(ui().work).toMatchObject({ total: 20 })
      run(() => ui().stopWork())
      run(() => root.unmount())
      container.remove()
    }
  })

  it('with it on, the hold counts in after the reps, with its own length, else the one in Settings', () => {
    open(superset({ countInSec: 5 }), { countInSec: 10, autoHolds: true })
    tick(0)
    expect(ui().countIn).toMatchObject({ total: 5, owner: { idx: 1, i: 0 } })
    expect(ui().countIn.byHand).toBeFalsy()
    run(() => { ui().stopCountIn(); root.unmount(); container.remove() })
    open(superset({ autoHold: true }), { countInSec: 10 })
    tick(0)
    expect(ui().countIn).toMatchObject({ total: 10 })
    wait(10_000 + 20_000)
    expect(sets(1)[0]).toMatchObject({ done: true, sec: 20 })
    // The round's rest, then the reps, which start nothing.
    wait(60_000)
    idle()
  })

  it('with the countdown off, the hold still waits for an open sheet, however late the end of the rest is seen', () => {
    open([hang()], { autoHolds: true, countInSec: 0 })
    run(() => { ui().openSheet(() => null); ui().startRest(10, 0) })
    run(() => { vi.setSystemTime(Date.now() + 10_007); document.dispatchEvent(new Event('visibilitychange')) })
    expect(ui().work).toBeNull()
    expect(ui().countIn).toMatchObject({ waiting: true })
    run(() => ui().closeAll())
    wait(300)
    expect(ui().work).toMatchObject({ total: 20 })
  })

  it('a hold that starts by itself starts at the end of the rest with the countdown off', () => {
    open([hang()], { autoHolds: true, countInSec: 0 })
    tap(play())
    wait(20_000 + 60_000)
    expect(ui().countIn).toBeNull()
    expect(ui().work).toMatchObject({ total: 20, owner: { i: 1 } })
  })
})

describe('while it counts in', () => {
  it('ticking the set by hand ends the count-in', () => {
    open([hang([20, 20], { restOff: true })])
    tap(play())
    tick(0)
    expect(ui().countIn).toBeNull()
    // Only the rest's own alert is left.
    expect(phone.booked).toMatchObject({ title: expect.stringContaining('Rest’s over') })
    wait(10_000)
    expect(ui().work).toBeNull()
  })

  it('ticking another set of the superset goes on with it, its alerts too', () => {
    open(superset(), { countInSec: 10 })
    tap(play(0))
    const { at, title } = phone.booked
    tick(0)
    expect(ui().countIn).toMatchObject({ owner: { idx: 1, i: 0 } })
    expect(phone.booked).toMatchObject({ at, title })
    wait(10_000)
    expect(ui().work).toMatchObject({ total: 20 })
  })

  it('a changed time is the one that is held, and the one the phone rings at', () => {
    open([hang()])
    tap(play())
    run(() => useStore.getState().update(s => { s.active.entries[0].sets[0].sec = 35 }))
    expect(phone.booked.cues).toMatchObject([{ dt: 35_000 }])
    wait(3000)
    expect(ui().work.total).toBe(35)
  })

  it('waits for an open sheet or a field with the keyboard, and goes on from where it was', () => {
    open([hang()], { countInSec: 10 })
    tap(play())
    wait(4000)
    run(() => { ui().openSheet(() => null) })
    wait(60_000)
    expect(ui().countIn).toMatchObject({ waiting: true, left: 6 })
    run(() => ui().closeAll())
    wait(1000)
    expect(ui().countIn).toMatchObject({ left: 5 })
    const field = container.querySelector('.setrow input')
    run(() => field.focus())
    wait(60_000)
    expect(ui().countIn).toMatchObject({ waiting: true, left: 5 })
    run(() => field.blur())
    wait(5000)
    expect(ui().work).not.toBeNull()
  })

  it('a workout paused from the menu stays paused when the menu closes', () => {
    open([hang()], { countInSec: 10 })
    tap(play())
    run(() => { ui().openSheet(() => null) })
    run(() => { togglePause(); ui().closeAll() })
    wait(60_000)
    expect(ui().countIn).toMatchObject({ paused: true, left: 10 })
  })

  it('follows its set when one above it is copied or removed, and back with Undo', () => {
    open([hang([30, 40, 50])], { countInSec: 10 })
    tap(play(1))
    run(() => { copyActiveSet(0, 0) })
    expect(ui().countIn.owner.i).toBe(2)
    run(() => { deleteActiveSet(0, 0) })
    run(() => ui().runToastAction())
    run(() => { deleteActiveSet(0, 0) })
    wait(10_000)
    expect(ui().work).toMatchObject({ total: 40, owner: { i: 1 } })
  })

  it('stays with its set when a warm-up is added above, and goes when the last set is taken off', () => {
    open([hang([40, 50])], { countInSec: 10 })
    tap(play(0))
    run(() => { addWarmup(0) })
    expect(sets()[ui().countIn.owner.i]).toMatchObject({ sec: 40 })
    run(() => ui().stopCountIn())
    tap(play(2))
    run(() => { removeSet(0) })
    expect(ui().countIn).toBeNull()
    expect(phone.booked).toBeNull()
  })

  it('starts nothing on an exercise that is no hold any more', () => {
    open([hang()])
    tap(play())
    run(() => useStore.getState().update(s => { s.active.entries[0].target = { mode: 'reps', sets: 2, reps: 8 } }))
    wait(5000)
    expect([ui().countIn, ui().work]).toEqual([null, null])
  })

  it('goes with its set or its exercise, and its alerts too', () => {
    open([hang(), dips()])
    const flow = { current: { marks: [0, 0], lastCur: null, reveal: false } }
    for (const drop of [() => deleteActiveSet(0, 0), () => skipExercise(flow, 0), () => removeActiveExercise(0)]) {
      run(() => { useStore.getState().update(s => { delete s.active.entries[0].skipped; s.active.cur = 0 }) })
      tap(play())
      expect(phone.booked).not.toBeNull()
      run(() => { drop() })
      expect(ui().countIn).toBeNull()
      expect(phone.booked).toBeNull()
      wait(5000)
      idle()
    }
  })

  it('the hold still starts when you left the workout screen, and logs to its set', () => {
    open([hang()])
    tap(play())
    run(() => root.unmount())
    root = null
    wait(3000)
    expect(ui().work).toMatchObject({ total: 20 })
    wait(20_000)
    expect(sets()[0]).toMatchObject({ done: true, sec: 20 })
  })

  it('a hold of a chain can be started over away from the workout screen', () => {
    open([hang()], { autoHolds: true })
    tap(play())
    wait(5000)
    run(() => root.unmount())
    root = null
    run(() => ui().restartHold())
    wait(3000)
    expect(ui().work).toMatchObject({ total: 20 })
  })

  it('discarding the workout ends it', () => {
    open([hang()])
    tap(play())
    run(() => useStore.getState().update(s => { s.active = null }))
    wait(5000)
    idle()
    expect(phone.booked).toBeNull()
  })
})

describe('on a locked phone', () => {
  it('rings go and the hold’s end, booked at the tap', () => {
    open([hang()], { countInSec: 10 })
    const t0 = Date.now()
    tap(play())
    expect(phone.booked).toMatchObject({ at: t0 + 10_000, cues: [{ dt: 20_000 }] })
    expect(phone.booked.title).toMatch(/^Go!/)
    wait(10_000)
    expect(phone.booked).toMatchObject({ at: t0 + 30_000, cues: [] })
    run(() => ui().finishWorkEarly())
    expect(phone.booked.title).not.toMatch(/Hold done/)
  })

  it('a reload while it counts calls its alerts off at the next start, and no others', async () => {
    const boot = async () => { vi.resetModules(); phone.booked = 'left'; await import('../store/useUI.ts') }
    open([hang()])
    tap(play())
    await boot()
    expect(phone.booked).toBeNull()
    await boot()
    expect(phone.booked).toBe('left')
  })

  it('with the app in the background, leaves each end to the phone’s own alert before it goes on', () => {
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    open([hang()])
    const t0 = Date.now()
    tap(play())
    const alert = phone.booked
    wait(3500)
    // Still the one that says go, untouched: it is ringing now.
    expect(phone.booked).toBe(alert)
    wait(1000)
    expect(ui().work).toMatchObject({ total: 20, endsAt: t0 + 23_000 })
    const done = phone.booked
    expect(done).toMatchObject({ at: t0 + 23_000 })
    run(() => { vi.advanceTimersByTime(t0 + 23_500 - Date.now()) })
    expect(phone.booked).toBe(done)
    wait(2000)
    expect(sets()[0]).toMatchObject({ done: true, sec: 20, at: t0 + 23_000 })
    expect(ui().timer).toMatchObject({ endsAt: t0 + 83_000 })
    hidden.mockRestore()
  })

  it('catches up from the clock: the hold ran from the end of the count-in, its rest from the hold’s end', () => {
    open([hang()], { countInSec: 5 })
    const t0 = Date.now()
    tap(play())
    run(() => { vi.setSystemTime(t0 + 40_000); document.dispatchEvent(new Event('visibilitychange')) })
    expect(sets()[0]).toMatchObject({ done: true, sec: 20, at: t0 + 25_000 })
    expect(ui().timer).toMatchObject({ total: 60, endsAt: t0 + 85_000 })
    // The rest's own alert, not one the count-in left behind.
    expect(phone.booked).toMatchObject({ at: t0 + 85_000 })
  })
})
