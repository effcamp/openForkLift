// @vitest-environment happy-dom
// A per-side exercise is one row a set with one tick (#390), and an L and an R row when the sides differ
// or when it is asked for.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Workout from './Workout.tsx'
import { DEF, useStore } from '../store/useStore.ts'
import { useUI } from '../store/useUI.ts'
import { makeSideSet, setSideField } from '@forklift/core/workout-model'

vi.mock('../lib/sound.ts', () => ({ prepareAudio: vi.fn(), beep: vi.fn(), vibrate: vi.fn(), alertBuzz: vi.fn(), unlock: vi.fn(), restOver: vi.fn() }))
vi.mock('../lib/api.ts', () => ({ api: vi.fn(() => Promise.resolve({})) }))

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const CURL = '0364' // dumbbell one arm wrist curl
const set = () => makeSideSet({ w: 25, r: 30 })
let root, container

function mount(sets, target = {}) {
  const S = structuredClone(DEF)
  S.unit = 'lb'
  S.effort = 'rpe'
  S.active = {
    id: 'sides', d: '2026-12-17', start: Date.now(), routineId: null, name: 'Sides', bw: null, cur: 0,
    entries: [{ id: CURL, target: { mode: 'reps', side: true, sets: sets.length, reps: 30, weight: 25, restSec: 60, ...target }, sets }],
  }
  useStore.setState({ S, user: null })
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  act(() => { root.render(<MemoryRouter><Workout /></MemoryRouter>) })
}
const sets = () => useStore.getState().S.active.entries[0].sets
const named = (name, from = container) => [...from.querySelectorAll('[aria-label]')].find(el => el.getAttribute('aria-label') === name)
const press = name => { act(() => { named(name).click() }) }
const apartRows = () => container.querySelectorAll('.setrow-side').length

beforeEach(() => useUI.setState({ sheets: [], toastMsg: '', timer: null, work: null }))
afterEach(() => {
  act(() => { root.unmount() })
  container.remove()
})

describe('a per-side exercise in a workout', () => {
  it('ticks both sides at once and starts the rest', () => {
    mount([set(), set()])
    expect(apartRows()).toBe(0)
    press('Set 1 done')
    expect(sets()[0]).toMatchObject({ done: true, r: 30, sides: { L: { done: true, r: 15 }, R: { done: true, r: 15 } } })
    expect(useUI.getState().timer?.total).toBe(60)
    press('Set 1 done')
    expect(sets()[0]).toMatchObject({ done: false, sides: { L: { done: false }, R: { done: false } } })
  })

  it('changes both sides, and the weight carries on to the next set', () => {
    mount([set(), set()])
    press('Set 1: Reps / side: Increase')
    expect(sets()[0]).toMatchObject({ r: 32, sides: { L: { r: 16 }, R: { r: 16 } } })
    press('Set 1: Weight (lb): Increase')
    const { w } = sets()[0]
    expect(w).toBeGreaterThan(25)
    for (const s of sets()) expect(s).toMatchObject({ w, sides: { L: { w }, R: { w } } })
  })

  it('shows two rows when the sides differ, and keeps them once they match again', () => {
    mount([setSideField(set(), 'R', 'r', 14), set()])
    expect(apartRows()).toBe(2)
    press('Set 1 (Right): Reps: Increase')
    expect(sets()[0].sides.R.r).toBe(15)
    expect(apartRows()).toBe(2)
  })

  it('ticks whichever side is still open when only one was done', () => {
    const half = set()
    half.sides.L.done = true
    mount([half])
    expect(apartRows()).toBe(1)
    press('Set 1 (Right) done')
    expect(sets()[0].done).toBe(true)
  })

  it('keeps the sides apart with a break between them', () => {
    mount([set()], { sideRestSec: 20 })
    expect(apartRows()).toBe(1)
    press('Set 1 (Left) done')
    expect(useUI.getState().timer?.total).toBe(20)
  })
})
