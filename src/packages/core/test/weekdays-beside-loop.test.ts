// The fixed weekdays saved from before a loop (#606): while the loop runs they do not name its routines, on any day.
import { describe, expect, it } from 'vitest'
import { effectiveRoutineIds } from '../history.ts'
import { queueOf, runningLoopIds, weekTally } from '../queue.ts'
import { startPass, chooseFixedWeek } from '../rotation.ts'
import { addDays } from '../time.ts'
import type { State } from '../model.ts'

const TODAY = '2026-09-10' // a Thursday
const NOW = Date.parse(TODAY + 'T08:00:00')
/** Monday to Saturday from before the loop, of routines that are in it now and one that is not. */
const WEEK = { 1: ['a'], 2: ['b'], 4: ['c'], 5: ['own', 'a'], 6: ['own'] }
const profile = (over: Record<string, unknown> = {}): State => {
  const s: unknown = {
    routines: ['a', 'b', 'c', 'own'].map(id => ({ id, name: id.toUpperCase(), ex: [] })),
    workouts: [],
    week: structuredClone(WEEK),
    dayPlan: {},
    ...over
  }
  return s as State
}
const loop = (over: Record<string, unknown> = {}, sequence = ['a', 'b', 'rest', 'c']): State => {
  const s = profile({ scheduleMode: 'rotation', rotation: { id: 'r1', sequence, label: '' }, ...over })
  if (!over.queue) startPass(s, TODAY, NOW)
  return s
}
const days = (s: State, from = TODAY) =>
  Array.from({ length: 7 }, (_, i) => effectiveRoutineIds(s, addDays(from, i), TODAY).join('+'))
const FIXED = ['c', 'own+a', 'own', '', 'a', 'b', '']

describe('fixed weekdays from before a loop', () => {
  it('without a loop they are the plan', () => {
    expect(days(profile())).toEqual(FIXED)
  })

  it('do not name the routines of a running loop, those of its other parts included; one that is not in it stays', () => {
    const s = loop()
    expect(queueOf(s)?.ids).toEqual(['a', 'b'])
    expect(days(s)).toEqual(['a', 'own', 'own', '', '', '', ''])
    // The days gone by as well: the week strip and the calendar ask about them.
    expect(days(s, '2026-09-03')).toEqual(['', 'own', 'own', '', '', '', ''])
  })

  it('also while the loop waits for its next part', () => {
    const queue = { ids: ['c'], since: NOW, startsOn: '2026-09-12', rotationId: 'r1' }
    const rotation = { id: 'r1', sequence: ['a', 'b', 'rest', 'c'], label: '', at: 3 }
    expect(days(loop({ queue, rotation }))).toEqual(['', 'own', 'c+own', '', '', '', ''])
  })

  it('nothing saved goes: with the loop off the weekdays are the plan again', () => {
    const s = loop()
    days(s)
    expect(s.week).toEqual(WEEK)
    chooseFixedWeek(s, TODAY)
    expect(s.week).toEqual(WEEK)
    expect(days(s)).toEqual(FIXED)
  })

  it('a day set by hand keeps its routine, whichever part of the loop it is of', () => {
    const s = loop({ dayPlan: { '2026-09-14': 'b', '2026-09-15': 'c' } })
    expect(days(s)).toEqual(['a', 'own', 'own', '', 'b', 'c', ''])
  })

  it('a planner’s week is no loop: its weekdays only stay behind it on its own day', () => {
    const queue = { ids: ['a', 'b'], since: NOW, startsOn: TODAY, label: 'W1' }
    expect(days(profile({ queue }))).toEqual(['a+c', 'own+a', 'own', '', 'a', 'b', ''])
    // A saved loop beside it that is not the one running does not hide anything either.
    const s = profile({ queue, rotation: { id: 'r1', sequence: ['a', 'b', 'c'], label: '' } })
    expect(runningLoopIds(s).size).toBe(0)
    expect(days(s)).toEqual(['a+c', 'own+a', 'own', '', 'a', 'b', ''])
  })

  it('a loop that cannot be read hides nothing', () => {
    const rotation = { id: 'r1', sequence: 'a', label: '' }
    expect(days(profile({ rotation }))).toEqual(FIXED)
    const queue = { ids: ['a'], since: NOW, startsOn: TODAY, rotationId: 'r1' }
    expect(days(profile({ rotation, queue }))).toEqual(['a+c', 'own', 'own', '', '', 'b', ''])
  })

  it('the week’s tally counts only the days of routines outside the loop', () => {
    // Two sessions of the running part, and Friday and Saturday.
    expect(weekTally(loop(), TODAY)).toEqual({ done: 0, planned: 4 })
    const queue = { ids: ['c'], since: NOW, startsOn: '2026-09-12', rotationId: 'r1' }
    expect(weekTally(loop({ queue }), TODAY)).toEqual({ done: 0, planned: 2 })
    expect(weekTally(profile(), TODAY)).toEqual({ done: 0, planned: 5 })
  })
})
