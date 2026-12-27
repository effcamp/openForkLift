// "Rest today" (rest-day.ts): the day goes free, the plan stays where it was, and it can be undone.
import { describe, expect, it } from 'vitest'
import { canRestOn, plannedWithoutRest, restOn, setDayPlan, trainAfterAll, undoRest } from '../rest-day.ts'
import { donePlans, planDay } from '../day-plans.ts'
import { comingDay } from '../coming-days.ts'
import { effectiveRoutineIds } from '../history.ts'
import { queueView } from '../queue.ts'
import { addDays } from '../time.ts'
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

// #639: a workout set by hand was written over by the rest day, and gone.
describe('rest today, with the workout set for it by hand in a loop', () => {
  const D = ['2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19'] as const
  const NOW = Date.parse('2026-12-14T09:00:00')
  // The running part is sa and ba; sb and bb belong to the next one, so the queue does not know them.
  const loop = (days: (string | undefined)[], over: Partial<State> = {}): State => {
    const S = base({
      rotation: { id: 'rot', sequence: ['sa', 'ba', 'rest', 'sb', 'bb', 'rest'], label: '' },
      queue: { ids: ['sa', 'ba'], since: NOW, startsOn: '2026-12-14', label: '', rotationId: 'rot' },
      ...over
    })
    days.forEach((v, i) => v && planDay(S, addDays(D[0], i), v, '2026-12-14'))
    return S
  }
  const days = (S: State) => D.map(iso => S.dayPlan?.[iso])

  it('moves it to tomorrow, and a rest day there takes it', () => {
    const S = loop(['sb', 'rest', 'bb', 'sa'])
    expect(restOn(S, TODAY, TODAY).moves).toEqual([[TOMORROW, 'sb']])
    expect(days(S)).toEqual(['rest', 'sb', 'bb', 'sa', undefined])
    expect(effectiveRoutineIds(S, TODAY, TODAY)).toEqual([])
    expect(effectiveRoutineIds(S, TOMORROW, TODAY)).toEqual(['sb'])
  })

  it('moves the workouts after it along, up to the first open day', () => {
    const S = loop(['sb', 'bb', 'sa', undefined, 'ba'])
    expect(restOn(S, TODAY, TODAY).moves.map(([, id]) => id)).toEqual(['sb', 'bb', 'sa'])
    expect(days(S)).toEqual(['rest', 'sb', 'bb', 'sa', 'ba'])
  })

  it('leaves a fixed weekday beside the loop its own', () => {
    const S = loop(['sb'], { week: { 3: ['core'] } })
    S.routines = [...routines, { id: 'core', name: 'core', ex: [] }]
    restOn(S, TODAY, TODAY)
    expect(days(S)).toEqual(['rest', undefined, 'sb', undefined, undefined])
  })

  it('Undo puts every day back, one that was trained ahead still done', () => {
    const S = loop(['sb', 'ba', 'bb'])
    S.workouts = [{ ...trained('ba', '2026-12-14'), start: NOW + 1000 }]
    expect([...donePlans(S, 'ba').keys()]).toEqual([TOMORROW])
    const was = structuredClone({ dayPlan: S.dayPlan, planSince: S.planSince })
    const rested = restOn(S, TODAY, TODAY)
    expect(days(S)).toEqual(['rest', 'sb', 'bb', undefined, undefined])
    undoRest(S, rested)
    expect({ dayPlan: S.dayPlan, planSince: S.planSince }).toEqual(was)
    expect([...donePlans(S, 'ba').keys()]).toEqual([TOMORROW])
  })

  it('Train after all brings it back from tomorrow', () => {
    const S = loop(['sb', 'rest', 'bb'])
    restOn(S, TODAY, TODAY)
    expect(plannedWithoutRest(S, TODAY, TODAY)).toEqual(['sb'])
    trainAfterAll(S, TODAY, TODAY)
    expect(days(S)).toEqual(['sb', undefined, 'bb', undefined, undefined])
    expect(plannedWithoutRest(S, TODAY, TODAY)).toEqual([])
  })

  it('knows the workout behind a rest day that an older app wrote over it', () => {
    const S = loop(['sb', 'rest', 'bb'])
    setDayPlan(S, TODAY, 'rest')
    expect(plannedWithoutRest(S, TODAY, TODAY)).toEqual(['sb'])
    trainAfterAll(S, TODAY, TODAY)
    expect(days(S)).toEqual(['sb', 'rest', 'bb', undefined, undefined])
  })

  it('trained today without asking, it is not to do again tomorrow', () => {
    const S = loop(['sb'])
    restOn(S, TODAY, TODAY)
    S.workouts = [{ ...trained('sb', TODAY), start: Date.parse('2026-12-15T18:00:00') }]
    expect(comingDay(S, TOMORROW, TODAY).kind).toBe('open')
  })

  it('moves nothing when the workout was only next in the loop', () => {
    const S = loop([undefined, 'ba'])
    expect(restOn(S, TODAY, TODAY).moves).toEqual([])
    expect(days(S)).toEqual(['rest', 'ba', undefined, undefined, undefined])
  })
})
