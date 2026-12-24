// @vitest-environment happy-dom
// A tap on a day in Lift's calendar (#602): its workouts, and the walks and other activities with them.
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Workout } from '@forklift/core/model'
import type * as ActivitySheet from '../components/ActivitySheet.tsx'

const detail = vi.hoisted(() => vi.fn<(w: Workout) => void>())
const activity = vi.hoisted(() => vi.fn<(a: { id: string }) => void>())
vi.mock('../components/ActivitySheet.tsx', async original => ({
  ...(await original<typeof ActivitySheet>()),
  activitySheet: activity
}))
vi.mock('./WorkoutDetailSheet.tsx', () => ({ workoutDetailSheet: detail }))

import { DEF, useStore } from '../store/useStore.ts'
import { useUI } from '../store/useUI.ts'
import { dayWorkoutsSheet } from './DayWorkoutsSheet.tsx'

const DAY = '2026-12-15'
const squat = { id: 'w1', d: DAY, start: 1, end: 2, routineIds: ['a'], name: 'Squat A', entries: [] } as Workout
const having = (activities: object) =>
  useStore.setState({ S: { ...structuredClone(DEF), workouts: [squat], activities } })
const opened = () => {
  const host = document.createElement('div')
  const root = createRoot(host)
  const sheet = useUI.getState().sheets[0]
  act(() => root.render(sheet?.render(() => {})))
  const text = host.textContent
  act(() => root.unmount())
  return text
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.clearAllMocks()
  useUI.setState({ sheets: [] })
})
afterEach(() => vi.unstubAllGlobals())

it('lists the walk of the day under its one workout, where it is asked for', () => {
  having({ a: { d: DAY, sport: 'walk', min: 40 }, b: { d: '2026-12-16', sport: 'run', min: 30 } })
  dayWorkoutsSheet(DAY, [squat], true)
  expect(detail).not.toHaveBeenCalled()
  expect(opened()).toMatch(/Squat A[^R]*Walk40 min$/)
  dayWorkoutsSheet(DAY, [squat])
  expect(detail).toHaveBeenCalledWith(squat)
})

it('a day without a workout: its one activity itself, or the list of several', () => {
  const walk = { d: DAY, sport: 'walk', min: 40 }
  having({ a: walk })
  dayWorkoutsSheet(DAY, [], true)
  expect(activity).toHaveBeenCalledWith({ id: 'a' })
  expect(useUI.getState().sheets).toHaveLength(0)
  having({ a: walk, b: { ...walk, sport: 'yoga', min: 30 } })
  dayWorkoutsSheet(DAY, [], true)
  expect(activity).toHaveBeenCalledTimes(1)
  expect(opened()).toMatch(/Walk40 min/)
  expect(opened()).toMatch(/Yoga & pilates30 min/)
})

it('opens the one workout of a day without any', () => {
  having({ a: { at: 1, end: 2, no: true } })
  dayWorkoutsSheet(DAY, [squat], true)
  expect(detail).toHaveBeenCalledWith(squat)
  expect(useUI.getState().sheets).toHaveLength(0)
})
