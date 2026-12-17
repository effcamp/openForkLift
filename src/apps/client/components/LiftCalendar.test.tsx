// @vitest-environment happy-dom
// Lift's history calendar (issue #369): two weeks that open to the month, a tap on a trained day,
// and the way to the whole history.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { State } from '@forklift/core/model'

const mocks = vi.hoisted(() => ({
  S: null as unknown as State,
  nav: vi.fn<(to: string, opts?: object) => void>(),
  day: vi.fn<(iso: string, list: object[]) => void>()
}))
vi.mock('../store/useStore.ts', () => {
  const snap = () => ({ S: mocks.S })
  const useStore = (f: (s: { S: State }) => unknown) => f(snap())
  useStore.getState = snap
  return { useStore }
})
vi.mock('../store/gym-records.ts', () => ({ useWorkouts: () => mocks.S.workouts }))
vi.mock('react-router-dom', () => ({ useNavigate: () => mocks.nav }))
vi.mock('../sheets.tsx', () => ({ dayWorkoutsSheet: mocks.day }))

import LiftCalendar from './LiftCalendar.tsx'

let host: HTMLDivElement
let root: Root
const mount = (workouts: object[]) => {
  mocks.S = {
    accent: 'yellow',
    weekStart: 1,
    week: { 1: ['a'] },
    routines: [{ id: 'a', name: 'Squat A', ex: [] }],
    workouts
  } as unknown as State
  act(() => root.render(<LiftCalendar />))
}
const button = (label: string) => host.querySelector<HTMLButtonElement>(`button[aria-label^="${label}"]`)
const days = () => [...host.querySelectorAll<HTMLButtonElement>('.cal-d')]

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  vi.useFakeTimers({ now: new Date(2026, 11, 17, 12), toFake: ['Date'] })
  vi.clearAllMocks()
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.useRealTimers()
})

const squat = { id: 'w1', d: '2026-12-15', routineIds: ['a'], name: 'Squat A', entries: [] }

describe('LiftCalendar', () => {
  it('is not there before the first workout', () => {
    mount([])
    expect(host.innerHTML).toBe('')
  })

  it('shows two weeks with a dot per workout, and opens the one you tap', () => {
    mount([squat])
    expect(days()).toHaveLength(14)
    expect(host.querySelectorAll('.cal-marks i')).toHaveLength(1)
    expect(host.textContent).toContain('2 days ago')
    const trained = days().filter(d => !d.disabled)
    expect(trained.map(d => d.textContent)).toEqual(['15'])
    act(() => trained[0]?.click())
    expect(mocks.day).toHaveBeenCalledWith('2026-12-15', [squat])
  })

  it('opens to the month, back to the first workout and no further ahead than now', () => {
    mount([{ ...squat, id: 'w0', d: '2026-11-03' }, squat])
    act(() => button('Show the month')?.click())
    expect(days()).toHaveLength(31)
    expect(button('Next month')?.disabled).toBe(true)
    act(() => button('Previous month')?.click())
    expect(host.textContent).toContain('November 2026')
    expect(days()).toHaveLength(30)
    expect(button('Previous month')?.disabled).toBe(true)
    act(() => button('Show two weeks')?.click())
    expect(days()).toHaveLength(14)
  })

  it('leads to the whole history, which comes back to Lift', () => {
    mount([squat])
    act(() => host.querySelector<HTMLButtonElement>('.lift-cal-all')?.click())
    expect(mocks.nav).toHaveBeenCalledWith('/history', { state: { from: '/plan' } })
  })
})
