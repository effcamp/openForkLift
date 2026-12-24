// "Rest today" (rest-day.ts): the day goes free, the plan stays where it was, and it can be undone.
import { describe, expect, it } from 'vitest'
import { canRestOn, plannedWithoutRest, setDayPlan } from '../rest-day.ts'
import { donePlans, planDay } from '../day-plans.ts'
import { effectiveRoutineIds } from '../history.ts'
import { queueView } from '../queue.ts'
import type { State, Workout } from '../model.ts'

const TODAY = '2026-12-15' // a Tuesday
const TOMORROW = '2026-12-16'
const routines = ['sa', 'ba', 'sb', 'bb'].map(id => ({ id, name: id, ex: [] }))
const base = (over: Partial<State>): State => ({ routines, workouts: [], week: {}, dayPlan: {}, ...over })
const rotation = (over: Partial<State> = {}): State =>
  base({
    rotation: { id: 'rot', sequence: ['sa', 'ba', 'sb', 'bb'], label: '' },
    queue: { ids: ['sa', 'ba', 'sb', 'bb'], since: 1, startsOn: '2026-12-10', label: '', rotationId: 'rot' },
    ...over
  })
const trained = (id: string, d: string): Workout => ({
  id: 'w' + id,
  d,
  start: 2,
  routineIds: [id],
  name: id,
  entries: []
})

describe('rest today', () => {
  it('frees the day in a rotation and keeps the session next, today and tomorrow', () => {
    const S = rotation({ workouts: [trained('sa', '2026-12-14')] })
    expect(canRestOn(S, TODAY, TODAY)).toBe(true)
    setDayPlan(S, TODAY, 'rest')
    expect(effectiveRoutineIds(S, TODAY, TODAY)).toEqual([])
    expect(queueView(S, TODAY)?.items.find(i => i.state === 'next')?.id).toBe('ba')
    expect(effectiveRoutineIds(S, TOMORROW, TOMORROW)).toEqual(['ba'])
  })

  it('on a day whose routine was trained ahead: the workout does no other planned day, and Undo makes it done again', () => {
    const S = rotation()
    for (const iso of [TODAY, '2026-12-18']) planDay(S, iso, 'sa', '2026-12-13')
    S.workouts = [{ ...trained('sa', '2026-12-14'), start: Date.parse('2026-12-14T18:00:00') }]
    expect([...donePlans(S, 'sa').keys()]).toEqual([TODAY])
    setDayPlan(S, TODAY, 'rest')
    expect([...donePlans(S, 'sa').keys()]).toEqual([])
    setDayPlan(S, TODAY, 'sa')
    expect([...donePlans(S, 'sa').keys()]).toEqual([TODAY])
  })

  it('passes over a fixed weekday for that date only', () => {
    const S = base({ week: { 2: ['sa'], 3: ['ba'] } })
    setDayPlan(S, TODAY, 'rest')
    expect(effectiveRoutineIds(S, TODAY, TODAY)).toEqual([])
    expect(effectiveRoutineIds(S, TOMORROW, TODAY)).toEqual(['ba'])
    expect(effectiveRoutineIds(S, '2026-12-22', TODAY)).toEqual(['sa'])
  })

  it('knows the plan behind the rest day, and gives it back', () => {
    const S = rotation()
    expect(plannedWithoutRest(S, TODAY, TODAY)).toEqual([])
    setDayPlan(S, TODAY, 'rest')
    expect(canRestOn(S, TODAY, TODAY)).toBe(false)
    expect(plannedWithoutRest(S, TODAY, TODAY)).toEqual(['sa'])
    setDayPlan(S, TODAY, undefined)
    expect(S.dayPlan).toEqual({})
    expect(effectiveRoutineIds(S, TODAY, TODAY)).toEqual(['sa'])
  })

  it('offers neither once you trained, or on a day with no plan', () => {
    const S = rotation({ workouts: [trained('sa', TODAY)] })
    expect(canRestOn(S, TODAY, TODAY)).toBe(false)
    setDayPlan(S, TODAY, 'rest')
    expect(plannedWithoutRest(S, TODAY, TODAY)).toEqual([])
    const free = base({ dayPlan: { [TODAY]: 'rest' } })
    expect(canRestOn(free, TODAY, TODAY)).toBe(false)
    expect(plannedWithoutRest(free, TODAY, TODAY)).toEqual([])
  })
})
