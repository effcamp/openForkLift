// @vitest-environment happy-dom
// Lift's + and the bar of a running workout (issue #336), which took over from the Start tab.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { State } from '@forklift/core/model'
import { todayISO } from '@forklift/core/format'
import { DEF, useStore } from '../store/useStore.ts'
import { useUI } from '../store/useUI.ts'
import { rememberPlanView } from '../lib/plan-view.ts'
import LiftFab from './LiftFab.tsx'
import WorkoutBar from './WorkoutBar.tsx'

const mocks = vi.hoisted(() => ({
  nav: vi.fn<(to: string) => void>(),
  start: vi.fn<(ids: string[]) => void>(),
  pick: vi.fn<() => void>()
}))
vi.mock('react-router-dom', () => ({ useNavigate: () => mocks.nav }))
vi.mock('./StartSheets.tsx', () => ({ startOrPreview: mocks.start, startPickerSheet: mocks.pick }))

let host: HTMLDivElement
let root: Root
const original = useStore.getState().S
const set = (over: object) => {
  const S = { ...structuredClone(DEF), ...over } as unknown as State
  act(() => useStore.setState({ S }))
}
const everyDay = (...ids: string[]) => Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map(d => [d, ids]))
const plan = { routines: [{ id: 'a', name: 'Bench A', ex: [{ id: '0025' }] }], week: everyDay('a') }
const plus = () => host.querySelector<HTMLButtonElement>('#page-fab')
const ways = () => {
  const sheet = useUI.getState().sheets.at(-1)
  if (!sheet) return []
  act(() => root.render(<>{sheet.render(() => useUI.getState().closeSheet(sheet.id))}</>))
  return [...host.querySelectorAll<HTMLButtonElement>('.dial-way')]
}

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  vi.clearAllMocks()
  localStorage.clear()
  useUI.setState({ sheets: [] })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  useStore.setState({ S: original })
  useUI.setState({ sheets: [] })
})

describe('the + on Lift', () => {
  const mount = () => act(() => root.render(<LiftFab />))

  it('offers today’s session by name, nearest the +, and any other workout', () => {
    set(plan)
    mount()
    act(() => plus()?.click())
    const list = ways()
    expect(list.map(w => w.textContent)).toEqual(['Another workout', 'Easy session', 'Short on time', 'Start Bench A'])
    act(() => list[3]?.click())
    expect(mocks.start).toHaveBeenCalledWith(['a'])
    expect(useUI.getState().sheets).toHaveLength(0)
  })

  it('goes straight to the picker on a rest day, and once today is done', () => {
    set({ ...plan, week: {} })
    mount()
    act(() => plus()?.click())
    expect(mocks.pick).toHaveBeenCalledTimes(1)
    set({ ...plan, workouts: [{ id: 'w', d: todayISO(), routineIds: ['a'], entries: [] }] })
    act(() => plus()?.click())
    expect(mocks.pick).toHaveBeenCalledTimes(2)
    expect(useUI.getState().sheets).toHaveLength(0)
  })

  it('is not on the Exercises view, nor while a workout runs', () => {
    set(plan)
    mount()
    act(() => rememberPlanView('exercises'))
    expect(plus()).toBeNull()
    act(() => rememberPlanView('routines'))
    expect(plus()).not.toBeNull()
    set({ ...plan, active: { id: 'x', name: 'Bench A', entries: [], start: 1 } })
    expect(plus()).toBeNull()
  })
})

describe('the bar of a running workout', () => {
  const bar = () => host.querySelector<HTMLButtonElement>('#workout-bar')
  const mount = () => act(() => root.render(<WorkoutBar />))

  it('is there only with a workout, shows its time and goes back to it', () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 17, 18) })
    try {
      set(plan)
      mount()
      expect(bar()).toBeNull()
      expect(document.body.classList.contains('workout-on')).toBe(false)
      set({ ...plan, active: { id: 'x', name: 'Bench A', entries: [], start: Date.now() - 754_000 } })
      expect(bar()?.textContent).toBe('Bench A12:34')
      expect(bar()?.getAttribute('aria-label')).toBe('Resume Bench A')
      expect(document.body.classList.contains('workout-on')).toBe(true)
      act(() => vi.advanceTimersByTime(2000))
      expect(bar()?.textContent).toBe('Bench A12:36')
      act(() => bar()?.click())
      expect(mocks.nav).toHaveBeenCalledWith('/workout')
    } finally {
      vi.useRealTimers()
    }
  })

  it('has no clock for a saved workout being edited', () => {
    set({ ...plan, active: { id: 'x', name: 'Bench A', entries: [], start: 1, editingWorkoutId: 'w1' } })
    mount()
    expect(bar()?.textContent).toBe('Bench AEdit')
  })
})
