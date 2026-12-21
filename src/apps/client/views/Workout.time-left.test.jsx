// @vitest-environment happy-dom
// The workout header as a player's timeline (#478): time so far, minutes left, finish time. What is shown in
// each state; how the estimate is made is core/test/time-left.test.ts.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fmtClock } from '@forklift/core/format'
import Workout from './Workout.tsx'
import { DEF, useStore } from '../store/useStore.ts'
import { useUI } from '../store/useUI.ts'

vi.mock('../lib/sound.ts', () => ({ prepareAudio: vi.fn(), beep: vi.fn(), chime: vi.fn(), vibrate: vi.fn(), alertBuzz: vi.fn(), unlock: vi.fn(), restOver: vi.fn() }))
vi.mock('../lib/api.ts', () => ({ api: vi.fn(() => Promise.resolve({})), appBase: () => '/' }))

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const clone = v => JSON.parse(JSON.stringify(v))
const MIN = 60_000
const NOW = new Date(2026, 9, 23, 12, 0, 0).getTime()
let root, container

// Three sets, each resting 90 s: 90 to set up + 3 × 40 + 2 × 90 s = 6:30 from the start.
const rows = (n = 3) => Array.from({ length: n }, () => ({ w: 60, r: 10, done: false }))
const bench = (sets = rows()) => ({ id: '0025', target: { sets: 3, reps: 10, weight: 60, restSec: 90 }, sets })

function mount(entries = [bench()], active = {}) {
  const S = clone(DEF)
  S.weighIn = false
  S.active = { id: 's', d: '2026-10-23', start: NOW, routineIds: [], name: 'Push', bw: null, cur: 0, entries, ...active }
  useStore.setState({ S, user: null })
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container)
  act(() => root.render(<MemoryRouter><Workout /></MemoryRouter>))
}
const header = () => container.querySelector('.whdr')
const left = () => header().querySelector('[data-time-left]')
const said = () => header().querySelector('[data-time-said]')?.textContent
const edit = fn => act(() => useStore.getState().update(fn))
const pass = ms => act(() => { vi.advanceTimersByTime(ms) })

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
  localStorage.clear()
  useUI.setState({ sheets: [], toastMsg: '', timer: null, work: null })
})
afterEach(() => {
  act(() => root.unmount()); container.remove()
  vi.clearAllTimers(); vi.useRealTimers()
})

describe('the time left in the workout header (#478)', () => {
  it('shows the minutes left and the finish from the start, and says them in words', () => {
    mount()
    expect(left().textContent).toBe('−6 min · ' + fmtClock(NOW + 6.5 * MIN))
    expect(said()).toBe('About 6 minutes left, done around ' + fmtClock(NOW + 6.5 * MIN))
    expect(header().querySelector('.whdr-count').textContent).toBe('0/3 sets · 0 kg')
    pass(2 * MIN)
    expect(header().querySelector('.wtime-so-far').textContent).toBe('2:00')
    expect(left().textContent).toBe('−4 min · ' + fmtClock(NOW + 6.5 * MIN))
    expect(header().querySelector('.wprog i').style.width).toBe('31%')
  })

  it('keeps the finish time while it is less than 2 minutes off, and moves it when the sets change', () => {
    mount()
    pass(MIN)
    // A set a minute early: the estimate is shorter, the finish time stays.
    edit(s => { Object.assign(s.active.entries[0].sets[0], { done: true, at: Date.now() }) })
    expect(left().textContent).toContain(fmtClock(NOW + 6.5 * MIN))
    // One set less is what changes it at once: 1:00 done, 90 + 40 s to go.
    edit(s => { s.active.entries[0].sets.pop() })
    expect(left().textContent).toBe('−2 min · ' + fmtClock(NOW + 3 * MIN + 10_000))
  })

  it('has only the time so far when nothing is left, or in a freestyle workout without sets', () => {
    mount([bench(rows(1).map(s => ({ ...s, done: true, at: NOW })))])
    expect(left()).toBeNull()
    expect(header().querySelector('.wtime-so-far')).toBeTruthy()
    expect(header().querySelector('.wprog i').style.width).toBe('100%')
    edit(s => { s.active.entries = [] })
    expect(left()).toBeNull()
    expect(header().querySelector('.wprog i').style.width).toBe('0%')
  })

  it('stands still while paused, without a finish time', () => {
    mount()
    pass(MIN)
    edit(s => { s.active.pausedAt = Date.now() })
    const was = left().textContent
    expect(was).toBe('−5 min · Paused')
    expect(said()).toBe('About 5 minutes left, paused')
    pass(30 * MIN)
    expect(left().textContent).toBe(was)
  })

  it('a past workout and the editor stay as they were: the date, the sets, the volume by the bar', () => {
    for (const active of [{ backfill: { min: 60 } }, { editingWorkoutId: 'w1' }]) {
      mount([bench()], active)
      expect(header().querySelector('.wtime')).toBeNull()
      expect(header().querySelector('.sub').textContent).toContain('0/3 sets')
      expect(header().querySelector('.wprog-row [data-session-volume]').textContent).toBe('0 kg')
      if (!active.editingWorkoutId) { act(() => root.unmount()); container.remove() }
    }
  })
})
