import { describe, expect, it } from 'vitest'
import type { State, Workout } from '@forklift/core/model'
import {
  OTHER_DOT,
  addMonths,
  dotOf,
  keyRoutines,
  lastDone,
  monthDays,
  routineDots,
  twoWeeks,
  workoutsByDay
} from './lift-calendar.ts'

const w = (id: string, d: string, ...routineIds: string[]) => ({ id, d, routineIds, entries: [] }) as unknown as Workout
const state = (over: object) =>
  ({ accent: 'yellow', week: {}, workouts: [], routines: [], rotation: null, queue: null, ...over }) as unknown as State
const routines = (...ids: string[]) => ids.map(id => ({ id, name: id.toUpperCase(), ex: [] }))

describe('the days of the Lift calendar', () => {
  it('shows last week and this one, from the first day of the week', () => {
    const monday = twoWeeks('2026-12-17', 1)
    expect(monday).toHaveLength(14)
    expect([monday[0], monday[13]]).toEqual(['2026-12-07', '2026-12-20'])
    expect(twoWeeks('2026-12-17', 0)[0]).toBe('2026-12-06')
  })

  it('has every day of a month, the clock changes and a leap year included', () => {
    expect(monthDays('2026-03')).toHaveLength(31)
    expect(monthDays('2026-11').at(-1)).toBe('2026-11-30')
    expect(monthDays('2028-02').at(-1)).toBe('2028-02-29')
  })

  it('moves over the turn of the year', () => {
    expect(addMonths('2026-12', 1)).toBe('2027-01')
    expect(addMonths('2027-01', -1)).toBe('2026-12')
  })
})

describe('the dots of the Lift calendar', () => {
  it('gives the loop its colours first, in its order', () => {
    const S = state({ routines: routines('x', 'a', 'b'), rotation: { id: 'r', sequence: ['b', 'rest', 'a', 'b'] } })
    expect([...routineDots(S)]).toEqual([
      ['b', 'var(--acc)'],
      ['a', 'var(--blue)'],
      ['x', 'var(--green)']
    ])
  })

  it('passes over a colour that is the accent already', () => {
    const S = state({ accent: 'teal', routines: routines('a', 'b', 'c', 'd', 'e', 'f') })
    const dots = routineDots(S)
    expect([...dots.values()]).not.toContain('var(--teal)')
    expect(dots.has('f')).toBe(false)
    expect(dotOf(w('1', '2026-12-01', 'f'), dots)).toBe(OTHER_DOT)
  })

  it('marks freestyle workouts and deleted routines as other', () => {
    const dots = routineDots(state({ routines: routines('a') }))
    expect(dotOf(w('1', '2026-12-01'), dots)).toBe(OTHER_DOT)
    expect(dotOf(w('2', '2026-12-01', 'gone'), dots)).toBe(OTHER_DOT)
    expect(dotOf(w('3', '2026-12-01', 'gone', 'a'), dots)).toBe('var(--acc)')
  })

  it('names the planned routines, and others only when they were done on a day in sight', () => {
    const S = state({ routines: routines('a', 'b', 'c'), week: { 1: ['a'], 3: 'b' } })
    const dots = routineDots(S)
    expect(keyRoutines(S, dots, []).map(r => r.id)).toEqual(['a', 'b'])
    expect(keyRoutines(S, dots, [w('1', '2026-12-01', 'c')]).map(r => r.id)).toEqual(['a', 'b', 'c'])
  })

  it('knows when each routine was last done, combined days included', () => {
    const byDay = workoutsByDay([w('1', '2026-12-08', 'a'), w('2', '2026-12-10', 'a', 'b'), w('3', '2026-12-02', 'b')])
    expect([...lastDone(byDay)]).toEqual([
      ['a', '2026-12-10'],
      ['b', '2026-12-10']
    ])
  })
})
