import { describe, expect, it } from 'vitest'
import { donePlans, planDay } from '../day-plans.ts'
import { effectiveRoutineIds } from '../history.ts'
import { pinState } from '../queue.ts'
import { refillAfter, restartOnRedo, startPass } from '../rotation.ts'
import { addDays } from '../time.ts'
import type { State, Workout } from '../model.ts'

// Day 0 is a Monday.
const day = (i: number) => addDays('2026-09-07', i)
const at = (i: number, h = 18) => Date.parse(`${day(i)}T${String(h).padStart(2, '0')}:00:00`)
const profile = (sequence = ['a', 'b', 'c', 'd']): State => {
  const s = {
    routines: ['a', 'b', 'c', 'd', 'own'].map(id => ({ id, name: id.toUpperCase(), ex: [] })),
    workouts: [],
    week: {},
    dayPlan: {},
    scheduleMode: 'rotation',
    rotation: { id: 'r1', sequence, label: '' }
  } as unknown as State
  startPass(s, day(0), at(0, 6))
  return s
}
const workout = (id: string, i: number, h = 18) =>
  ({
    id: `${id}${i}-${h}`,
    d: day(i),
    start: at(i, h),
    routineIds: [id],
    name: id.toUpperCase(),
    entries: []
  }) as unknown as Workout
const finish = (s: State, w: Workout, i: number) => {
  s.workouts = [...s.workouts, w]
  restartOnRedo(s, w, day(i))
  refillAfter(s, w, day(i), at(i, 20))
}
const train = (s: State, id: string, i: number) => finish(s, workout(id, i), i)
const on = (s: State, i: number) => effectiveRoutineIds(s, day(i), day(i)).join('+') || '-'
const done = (s: State, id: string) =>
  [...donePlans(s, id).keys()].map(d => (Date.parse(d) - Date.parse(day(0))) / 864e5)

describe('a day set by hand for a routine of the loop is done by what the log says', () => {
  it('on the day, or in the six days before it; not by a workout that was there when it was planned', () => {
    const s = profile()
    train(s, 'a', 0)
    planDay(s, day(5), 'a', day(1))
    expect(on(s, 5)).toBe('a')
    train(s, 'a', 3)
    expect([on(s, 5), done(s, 'a')]).toEqual(['b', [5]])
    expect(s.dayPlan).toEqual({ [day(5)]: 'a' })
    const far = profile()
    planDay(far, day(7), 'a', day(0))
    train(far, 'a', 0)
    expect(done(far, 'a')).toEqual([])
  })

  it('one workout does one day: its own, or else the nearest', () => {
    const s = profile()
    for (const i of [3, 5]) planDay(s, day(i), 'a', day(0))
    train(s, 'a', 1)
    expect(done(s, 'a')).toEqual([3])
    s.workouts = [workout('a', 3)]
    expect(done(s, 'a')).toEqual([3])
    s.workouts = [workout('a', 1), workout('a', 2)]
    expect(done(s, 'a')).toEqual([3, 5])
  })

  it('a workout taken away, or opened again and finished, changes nothing else', () => {
    const s = profile()
    for (const i of [3, 5]) planDay(s, day(i), 'a', day(0))
    const [before, w] = [structuredClone(s), workout('a', 1)]
    s.workouts = [w]
    s.workouts = []
    expect([on(s, 3), on(s, 5)]).toEqual([on(before, 3), on(before, 5)])
    s.workouts = [w]
    expect(done(s, 'a')).toEqual([3])
  })

  it('a forgotten workout from before the plan is not the one that was planned', () => {
    const s = profile()
    planDay(s, day(4), 'a', day(3))
    finish(s, workout('a', 1), 3)
    expect(done(s, 'a')).toEqual([])
  })

  it('trained this morning on a device that had not heard of the plan: that was it', () => {
    const s = profile()
    planDay(s, day(2), 'a', day(0))
    s.workouts = [workout('a', 0, 7)]
    expect(on(s, 2)).toBe('b')
  })

  it('planned while it is being trained: that is another one', () => {
    const s = profile()
    s.active = workout('a', 0)
    planDay(s, day(2), 'a', day(0))
    s.workouts = [s.active]
    expect(done(s, 'a')).toEqual([])
  })

  it('an extra planned for a day and trained the day before leaves the loop where it is, as one on its day does', () => {
    for (const i of [3, 4]) {
      const s = profile()
      train(s, 'a', 0)
      train(s, 'b', 1)
      planDay(s, day(4), 'a', day(2))
      train(s, 'a', i)
      expect([on(s, 5), s.queue?.ids]).toEqual(['c', ['a', 'b', 'c', 'd']])
    }
  })
})

describe('the note beside a plan', () => {
  it('of the other days moves past the workout of a day that was done and is set to something else', () => {
    const s = profile()
    for (const i of [2, 5]) planDay(s, day(i), 'a', day(0))
    train(s, 'a', 1)
    planDay(s, day(2), 'rest', day(1))
    expect([on(s, 2), on(s, 5)]).toEqual(['-', 'a'])
    // Two that are done, and one to do: each keeps its own.
    const more = profile()
    for (const i of [2, 3, 5]) planDay(more, day(i), 'a', day(0))
    more.workouts = [workout('a', 0), workout('a', 1)]
    expect(done(more, 'a')).toEqual([2, 3])
    planDay(more, day(2), undefined, day(1))
    expect(done(more, 'a')).toEqual([3])
  })

  // The days are one setting and each note is a record: one device set a for day 4, another, not having heard, for day 5.
  it('counts for nothing when its day is not set to the routine: the workout does the day that is', () => {
    const s = profile()
    planDay(s, day(4), 'a', day(0))
    const other = profile()
    planDay(other, day(5), 'a', day(0))
    s.dayPlan = other.dayPlan
    s.planSince = { ...s.planSince, ...other.planSince }
    train(s, 'a', 3)
    expect([done(s, 'a'), on(s, 5)]).toEqual([[5], 'b'])
    s.dayPlan = { [day(4)]: 'rest', [day(5)]: 'a' }
    expect(done(s, 'a')).toEqual([5])
  })

  it('a day that is done and planned again is another workout, and takes none from the next one', () => {
    const s = profile()
    for (const i of [2, 5]) planDay(s, day(i), 'a', day(0))
    train(s, 'a', 1)
    planDay(s, day(2), 'a', day(1))
    expect([on(s, 2), on(s, 5)]).toEqual(['a', 'a'])
    train(s, 'a', 2)
    expect(done(s, 'a')).toEqual([2])
  })

  it('of a day that is still to do goes with it: the plan was moved, and the workout does the day it is on now', () => {
    for (const v of ['rest', undefined]) {
      const s = profile()
      planDay(s, day(2), 'a', day(0))
      planDay(s, day(2), v, day(0))
      planDay(s, day(4), 'a', day(0))
      train(s, 'a', 1)
      expect(on(s, 4)).toBe('b')
    }
  })

  it('is only for a routine of the loop, and goes two weeks after its day', () => {
    const s = profile()
    planDay(s, day(2), 'own', day(0))
    planDay(s, day(3), 'rest', day(0))
    expect(s.planSince).toBeUndefined()
    for (const i of [1, 17]) planDay(s, day(i), 'a', day(i - 1))
    expect(Object.keys(s.planSince ?? {})).toEqual([`${day(17)}:a`])
  })

  // An app from before writes the day alone.
  it('missing or damaged, the older rule reads the plan: done by any workout of its week', () => {
    for (const planSince of [undefined, {}, { [`${day(5)}:b`]: at(0, 0) }, { [`${day(5)}:a`]: null }, { x: 1 }]) {
      const s = profile()
      s.dayPlan = { [day(5)]: 'a', [day(8)]: 'a' }
      s.planSince = planSince as unknown as State['planSince']
      s.workouts = [workout('a', 1)]
      expect(pinState(s, 'a', day(2), day(5))).toBe('done')
      expect(pinState(s, 'a', day(2), day(8))).toBe('open')
    }
  })
})
