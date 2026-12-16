// @vitest-environment happy-dom
// The RPE target and back-off sets on the workout screen (#301, core/effort-target.ts): rating a set
// over the target makes the sets left lighter, says so, and can be undone.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Workout from './Workout.tsx'
import { DEF, useStore } from '../store/useStore.ts'
import { useUI } from '../store/useUI.ts'
import { applyAdjust } from '../lib/live-activity.ts'
import { withExUnit, shownWeight } from '@forklift/core/ex-unit'

vi.mock('../lib/sound.ts', () => ({ prepareAudio: vi.fn(), beep: vi.fn(), vibrate: vi.fn(), alertBuzz: vi.fn(), unlock: vi.fn(), restOver: vi.fn() }))
vi.mock('../lib/api.ts', () => ({ api: vi.fn(() => Promise.resolve({})) }))

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const clone = value => JSON.parse(JSON.stringify(value))
const BENCH = '0025'
const plan = { sets: 1, reps: 6, repsMin: 4, mode: 'reps', weight: 275, rpeTarget: 9, backoffSets: { sets: 2, pct: 15, reps: 8 } }
const bench = () => ({
  id: BENCH, target: plan, planned: { sets: 1, reps: 6, repsMin: 4 },
  sets: [{ w: 275, r: 5, rpe: 9, done: true }, { w: 235, r: 8, done: false, backoff: true }, { w: 235, r: 8, done: false, backoff: true }],
})

let root, container
beforeEach(() => { useUI.setState({ sheets: [], toastMsg: '', timer: null, work: null }) })
afterEach(() => {
  if (root) act(() => { root.unmount() })
  if (container) container.remove()
  root = container = null
})
function mount(entry, patch = {}) {
  const S = clone(DEF)
  Object.assign(S, { unit: 'lb', workoutView: 'list', effort: 'rpe' }, patch)
  S.active = { id: 'u-test', d: '2026-10-09', start: Date.now(), routineId: null, name: 'Bench A', bw: null, cur: 0, entries: [entry], workoutView: 'list' }
  useStore.setState({ S, user: null })
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  act(() => { root.render(<MemoryRouter><Workout /></MemoryRouter>) })
}
const sets = () => useStore.getState().S.active.entries[0].sets
const ws = () => sets().map(s => s.w)
const press = label => act(() => { container.querySelector(`[aria-label*="${label}"]`).click() })
const line = () => container.querySelector('.progline.eased')

describe('a set over its RPE target', () => {
  it('says the plan, lowers the back-off sets, and gives them back', () => {
    mount(bench())
    expect(container.querySelector('.planline').textContent).toBe('Plan: 1 × 4–6 + 2 × 8 at −15% · aim for RPE 9')
    expect(line()).toBe(null)
    const up = [...container.querySelectorAll('.effcell-stp button')].at(-1)
    act(() => { up.click() })
    if (sets()[0].rpe < 10) act(() => { [...container.querySelectorAll('.effcell-stp button')].at(-1).click() })
    expect(sets()[0].rpe).toBe(10)
    expect(ws()).toEqual([275, 225, 225])
    expect(line().textContent).toContain('That was RPE 10, with a target of RPE 9. The sets left are lighter: 235 → 225 lb.')
    act(() => { line().querySelector('button').click() })
    expect(ws()).toEqual([275, 235, 235])
    expect(line()).toBe(null)
  })

  it('the back-off sets follow the top set, and an extra one stays a back-off set', () => {
    const e = bench()
    e.sets[0] = { w: 275, r: 5, done: false }
    mount(e)
    press('Increase')
    expect(ws()).toEqual([280, 240, 240])
    act(() => { [...container.querySelectorAll('button')].find(b => /add set/i.test(b.textContent)).click() })
    expect(sets().map(s => !!s.backoff)).toEqual([false, true, true, true])
  })

  it('works from the notification too, in an exercise’s own unit', () => {
    const e = bench()
    e.sets[0] = { w: 124.7379, r: 5, done: false }
    e.sets[1].w = e.sets[2].w = 106.5942
    e.target = { ...plan, weight: 124.7379 }
    const S = { ...clone(DEF), unit: 'kg', effort: 'rpe', exUnit: withExUnit({}, BENCH, 'lb', 1), active: { id: 'a', d: '2026-10-09', start: 1, cur: 0, entries: [e] } }
    expect(applyAdjust(S, 0, 0, 'e', 10)).toBe(true)
    expect(S.active.entries[0].sets.map(s => shownWeight(S, BENCH, s.w))).toEqual([275, 225, 225])
    expect(S.active.entries[0].sets[0].w).toBe(124.7379)
  })
})
