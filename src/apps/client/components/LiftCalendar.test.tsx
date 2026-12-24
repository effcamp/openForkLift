// @vitest-environment happy-dom
// Lift's history calendar (issue #369): two weeks that open to the month, and a tap on a trained day.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { State } from '@forklift/core/model'

const mocks = vi.hoisted(() => ({
  S: null as unknown as State,

  day: vi.fn<(iso: string, list: object[], withActivities?: boolean) => void>(),
  plan: vi.fn<(iso: string) => void>()
}))
vi.mock('../store/useStore.ts', () => {
  const snap = () => ({ S: mocks.S })
  const useStore = (f: (s: { S: State }) => unknown) => f(snap())
  useStore.getState = snap
  return { useStore }
})
vi.mock('../store/gym-records.ts', () => ({ useWorkouts: () => mocks.S.workouts }))
vi.mock('../sheets.tsx', () => ({ dayWorkoutsSheet: mocks.day, dayOverrideSheet: mocks.plan }))

import LiftCalendar from './LiftCalendar.tsx'

let host: HTMLDivElement
let root: Root
const mount = (workouts: object[], activities: object = {}) => {
  mocks.S = {
    accent: 'yellow',
    weekStart: 1,
    week: { 1: ['a'] },
    routines: [{ id: 'a', name: 'Squat A', ex: [] }],
    workouts,
    activities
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
    expect(mocks.day).toHaveBeenCalledWith('2026-12-15', [squat], true)
  })

  describe('walks and other activities (#602)', () => {
    const walk = { d: '2026-12-16', sport: 'walk', min: 40, src: 'hc' }
    const line = () => [...host.querySelectorAll('.lift-cal-key li')].find(li => li.textContent?.includes('Walks'))
    const rings = () => days().filter(d => d.querySelector('.ring'))

    it('a day has one ring beside its dots, and the key a line with when the last one was', () => {
      const run = { d: '2026-12-15', sport: 'run', min: 30, src: 'manual' }
      mount([squat], { a: walk, b: run, c: { ...run, sport: 'yoga' } })
      expect(rings().map(d => d.getAttribute('aria-label'))).toEqual([
        expect.stringMatching(/, Squat A, Run, Yoga & pilates$/),
        expect.stringMatching(/, Walk$/)
      ])
      expect(host.querySelectorAll('.cal-marks i')).toHaveLength(3)
      expect(line()?.textContent).toBe('Walks and activitiesyesterday')
      expect(host.querySelector('.lift-cal-key')?.textContent).toContain('Squat A2 days ago')
    })

    it('says when the last one was, whatever a wrong date claims', () => {
      mount([squat], { a: walk, b: { ...walk, d: '2026-12-19' }, c: { ...walk, d: '2027-13-45' } })
      expect(line()?.textContent).toBe('Walks and activitiesyesterday')
    })

    it('a tap opens the day, or the workout with it when there was one', () => {
      mount([squat], { a: walk, b: { ...walk, d: '2026-12-15' } })
      act(() => rings()[1]?.click())
      expect(mocks.plan).toHaveBeenCalledWith('2026-12-16')
      expect(mocks.day).not.toHaveBeenCalled()
      act(() => rings()[0]?.click())
      expect(mocks.day).toHaveBeenCalledWith('2026-12-15', [squat], true)
    })

    it('a refused or removed one, or one before the two weeks, shows nothing', () => {
      const at = new Date(2026, 11, 16, 9).getTime()
      mount([squat], { a: { at, end: at + 24e5, no: true, _ts: 1 }, b: { _ts: 1 }, c: { ...walk, d: '2026-11-20' } })
      expect(rings()).toHaveLength(0)
      expect(line()).toBeUndefined()
      expect(days().filter(d => !d.disabled)).toHaveLength(1)
    })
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
})
