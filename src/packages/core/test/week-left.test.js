import { describe, expect, test } from 'vitest'
import { loopWeek, weekCount, workoutsLeft, weekTargetOf } from '../week-left.ts'
import { planDay } from '../day-plans.ts'

// 2026-10-28 is a Wednesday; the week (Monday start) runs 26 Oct to 1 Nov.
const TODAY = '2026-10-28'
const routines = [{ id: 'A', name: 'Push', ex: [] }, { id: 'B', name: 'Pull', ex: [] }, { id: 'C', name: 'Legs', ex: [] }]
const wk = (d, rid = 'A') => ({ id: 'w' + d + rid, d, start: new Date(d + 'T10:00:00').getTime(), name: 'x', routineIds: [rid], entries: [] })
const base = extra => ({ weekStart: 1, routines, workouts: [], week: {}, ...extra })

describe('workouts left this week (#753)', () => {
  test('a fixed week counts its planned days down', () => {
    const S = base({ week: { 1: ['A'], 3: ['B'], 5: ['C'], 6: ['A'] }, workouts: [wk('2026-10-26')] })
    expect(workoutsLeft(S, TODAY)).toEqual({ left: 3, of: 4, done: 1 })
  })
  test('more workouts than planned is zero left, never negative', () => {
    const S = base({ week: { 1: ['A'] }, workouts: [wk('2026-10-26'), wk('2026-10-27', 'B')] })
    expect(workoutsLeft(S, TODAY)).toEqual({ left: 0, of: 1, done: 2 })
  })
  test('today’s planned routine still open is never "all done", however many came before (QA2 1.4.5)', () => {
    // Mon A, Tue B and Wed C planned; Mon, Tue and an extra on Mon already reach the count of 3.
    const S = base({ week: { 1: ['A'], 2: ['B'], 3: ['C'] }, workouts: [wk('2026-10-26'), wk('2026-10-26', 'B'), wk('2026-10-27', 'B')] })
    expect(workoutsLeft(S, TODAY)).toEqual({ left: 1, of: 3, done: 3 })
    // Today's Legs logged: done for real.
    expect(workoutsLeft({ ...S, workouts: [...S.workouts, wk(TODAY, 'C')] }, TODAY).left).toBe(0)
    // Today moved to rest: nothing open.
    expect(workoutsLeft({ ...S, dayPlan: { [TODAY]: 'rest' } }, TODAY).left).toBe(0)
  })
  test('last week does not count', () => {
    const S = base({ week: { 1: ['A'], 3: ['B'] }, workouts: [wk('2026-10-20')] })
    expect(workoutsLeft(S, TODAY).left).toBe(2)
  })
  test('nothing planned, nothing said', () => {
    expect(workoutsLeft(base(), TODAY)).toBe(null)
    expect(workoutsLeft(null, TODAY)).toBe(null)
  })
  test('the target is 1 to 7, anything else is none', () => {
    expect(weekTargetOf({ weekTarget: 3 })).toBe(3)
    expect(weekTargetOf({ weekTarget: 0 })).toBe(null)
    expect(weekTargetOf({ weekTarget: 9 })).toBe(null)
    expect(weekTargetOf({})).toBe(null)
  })
})

describe('the week of a loop (#620)', () => {
  const rotation = { id: 'rot', sequence: ['A', 'B', 'C'], label: '' }
  const queue = { ids: ['A', 'B', 'C'], since: 0, startsOn: '2026-10-01', label: '', rotationId: 'rot' }
  const loop = extra => base({ scheduleMode: 'rotation', rotation, queue, ...extra })
  const two = [wk('2026-10-26'), wk('2026-10-27', 'B')]

  test('is what was done, with a weekly target or without one, and never a countdown', () => {
    for (const weekTarget of [undefined, 1, 4]) {
      const S = loop({ workouts: two, weekTarget })
      expect(loopWeek(S, TODAY)).toEqual({ done: 2, planned: 0 })
      expect(workoutsLeft(S, TODAY)).toBe(null)
    }
  })
  test('counts the days later this week with a routine of the loop picked, not next week’s', () => {
    const dayPlan = { '2026-10-31': 'C', '2026-11-01': 'A', '2026-11-02': 'B' }
    expect(loopWeek(loop({ workouts: two, dayPlan }), TODAY)).toEqual({ done: 2, planned: 2 })
    // With the week from Sunday, 1 November is next week's.
    expect(loopWeek(loop({ workouts: two, dayPlan, weekStart: 0 }), TODAY)).toEqual({ done: 2, planned: 1 })
  })
  test('the week starts where the person says: Sunday’s workout is this week’s or last week’s', () => {
    const S = loop({ workouts: [wk('2026-10-25'), ...two] })
    expect(loopWeek(S, TODAY).done).toBe(2)
    expect(loopWeek({ ...S, weekStart: 0 }, TODAY).done).toBe(3)
  })
  test('today’s own session is not among the planned, before it is done or after', () => {
    const S = loop({ workouts: two, dayPlan: { [TODAY]: 'C' } })
    expect(loopWeek(S, TODAY)).toEqual({ done: 2, planned: 0 })
    expect(loopWeek({ ...S, workouts: [...two, wk(TODAY, 'C')] }, TODAY)).toEqual({ done: 3, planned: 0 })
  })
  test('a rest day, a deleted routine and one outside the loop are not planned sessions of it', () => {
    const other = { id: 'X', name: 'Core', ex: [] }
    const dayPlan = { '2026-10-29': 'rest', '2026-10-30': 'gone', '2026-10-31': 'X' }
    expect(loopWeek(loop({ routines: [...routines, other], workouts: two, dayPlan }), TODAY)).toEqual({ done: 2, planned: 0 })
  })
  test('a picked day trained early is done, not planned as well', () => {
    const S = loop({ workouts: [...two], dayPlan: {} })
    planDay(S, '2026-10-31', 'C', TODAY)
    expect(loopWeek(S, TODAY)).toEqual({ done: 2, planned: 1 })
    S.workouts.push(wk(TODAY, 'C'))
    expect(loopWeek(S, TODAY)).toEqual({ done: 3, planned: 0 })
  })
  test('one that is not running yet still has its week', () => {
    expect(loopWeek(loop({ queue: null, workouts: two }), TODAY)).toEqual({ done: 2, planned: 0 })
  })
  test('nothing done and nothing planned, nothing said', () => {
    expect(loopWeek(loop(), TODAY)).toBe(null)
    expect(loopWeek(loop({ weekTarget: 4 }), TODAY)).toBe(null)
    expect(loopWeek(null, TODAY)).toBe(null)
  })
  test('fixed weekdays and a coach’s week are none, and keep their countdown', () => {
    const week = base({ week: { 1: ['A'], 5: ['B'] }, workouts: [wk('2026-10-26')] })
    expect(loopWeek(week, TODAY)).toBe(null)
    expect(workoutsLeft(week, TODAY)).toEqual({ left: 1, of: 2, done: 1 })
    const coach = base({ queue: { ...queue, startsOn: '2026-10-26', rotationId: undefined }, workouts: [wk('2026-10-26')] })
    expect(loopWeek(coach, TODAY)).toBe(null)
    expect(workoutsLeft(coach, TODAY)).toEqual({ left: 2, of: 3, done: 1 })
    expect(weekCount(week, TODAY)).toEqual({ done: 1, planned: 2 })
    expect(weekCount(coach, TODAY)).toEqual({ done: 1, planned: 3 })
  })
  test('the week card’s count is what is done, out of nothing', () => {
    const dayPlan = { '2026-10-31': 'C' }
    expect(weekCount(loop({ workouts: two, dayPlan, weekTarget: 4 }), TODAY)).toEqual({ done: 2, planned: 0 })
    expect(weekCount(loop({ dayPlan }), TODAY)).toEqual({ done: 0, planned: 0 })
    expect(weekCount(loop(), TODAY)).toEqual({ done: 0, planned: 0 })
  })
})
