// @vitest-environment happy-dom
// #753: Home counts the week's plan down, "2 of 4 left this week", and says so when it is done.
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { useStore } from '../store/useStore.ts'
import { todayISO } from '@forklift/core/format'
import Home from './Home.tsx'

vi.mock('../components/FoodHome.tsx', () => ({ default: () => null, foodOnHome: () => false })) // asks the server
vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }))
vi.mock('../sheets.tsx', () => ({
  bwSheet: vi.fn(), goalSheet: vi.fn(), dayOverrideSheet: vi.fn(),
  calendarSheet: vi.fn(), startFlow: vi.fn(), bwDeltaColor: () => '', weighInsSheet: vi.fn(),
}))

let host, root
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove(); vi.useRealTimers() })

const routines = [{ id: 'A', name: 'Push', ex: [] }, { id: 'B', name: 'Pull', ex: [] }]
const mountWith = patch => {
  useStore.setState(s => ({ S: { ...s.S, routines, workouts: [], bodyweight: [], dayPlan: {}, week: {}, active: null, queue: null, rotation: null, scheduleMode: null, weekStart: 1, ...patch }, user: null }))
  act(() => root.render(<Home />))
}
const line = () => host.querySelector('.wkleft')?.textContent

describe('workouts left this week on Home (#753)', () => {
  it('counts the planned days down', () => {
    mountWith({ week: { 1: ['A'], 2: ['B'], 4: ['A'], 6: ['B'] } })
    expect(line()).toBe('4 of 4 left this week')
  })
  it('says so when the week is done', () => {
    mountWith({ week: { 1: ['A'] }, workouts: [{ id: 'w', d: todayISO(), start: Date.now(), name: 'Push', routineIds: ['A'], entries: [] }] })
    expect(line()).toBe('All done this week')
  })
  it('says nothing without a plan', () => {
    mountWith({})
    expect(line()).toBeUndefined()
  })
})

describe('the week of a loop on Home (#620)', () => {
  const rotation = { id: 'rot', sequence: ['A', 'B'], label: '' }
  const queue = { ids: ['A', 'B'], since: 0, startsOn: '2026-10-01', label: '', rotationId: 'rot' }
  const did = (d, id) => ({ id: 'w' + d, d, start: new Date(d + 'T10:00:00').getTime(), name: 'x', routineIds: [id], entries: [] })
  const loop = patch => mountWith({ scheduleMode: 'rotation', rotation, queue, ...patch })
  const workouts = [did('2026-10-26', 'A'), did('2026-10-27', 'B'), did('2026-10-28', 'A')]
  // A Thursday.
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-29T12:00:00') }) })

  it('says what is done, and nothing of what is left, with a weekly target too', () => {
    loop({ workouts })
    expect(line()).toBe('3 done this week')
    loop({ workouts, weekTarget: 3 })
    expect(line()).toBe('3 done this week')
    expect(host.querySelector('.today-card').textContent).not.toMatch(/left this week|All done/)
  })
  it('and the days picked for later this week', () => {
    loop({ workouts, weekTarget: 4, dayPlan: { '2026-10-31': 'B', '2026-11-01': 'A' } })
    expect(line()).toBe('3 done this week · 2 planned')
    loop({ dayPlan: { '2026-10-31': 'B' } })
    expect(line()).toBe('1 planned this week')
  })
  it('says nothing with neither', () => {
    loop({ weekTarget: 4 })
    expect(line()).toBeUndefined()
  })
})
