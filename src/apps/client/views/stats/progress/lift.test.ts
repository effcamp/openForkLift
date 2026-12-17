import { describe, expect, it } from 'vitest'
import { EXIDX, isAssisted } from '@forklift/core/exercises'
import type { SetRow, State, Workout } from '@forklift/core/model'
import { liftOf, metricReader, sessionsOf, topSetOf } from './lift.ts'

const set = (w: number, r: number): SetRow => ({ mode: 'reps', w, r, done: true })
const workout = (day: number, id: string, sets: SetRow[]) =>
  ({
    id: 'w' + day,
    d: '2026-12-0' + day,
    start: day * 86400000,
    entries: [{ id, target: { id, mode: 'reps' }, sets }]
  }) as unknown as Workout
const lift = (id: string, ...days: SetRow[][]) => {
  const S = { unit: 'kg', workouts: days.map((sets, i) => workout(i + 1, id, sets)) } as unknown as State
  return liftOf(S, id, metricReader(S))
}
const BENCH = '0025'

describe('the exercise on the progress chart', () => {
  it('takes the heaviest set, and the one with more reps on a tie', () => {
    const bench = lift(BENCH, [set(60, 8)])
    expect(topSetOf(bench, [set(60, 8), set(80, 4), set(80, 6), set(70, 9)])).toMatchObject({ w: 80, r: 6 })
    expect(topSetOf(bench, [])).toBeNull()
  })

  it('reads an assistance machine the other way: the least help is the best', () => {
    const id = Object.keys(EXIDX).find(x => isAssisted(x))!
    const assisted = lift(id, [set(30, 8)], [set(20, 8)], [set(25, 8)])
    expect(sessionsOf(assisted).best).toBe(20)
    expect(topSetOf(assisted, [set(30, 8), set(20, 5)])).toMatchObject({ w: 20 })
  })

  it('counts reps for an exercise that was never loaded', () => {
    const bare = lift(BENCH, [set(0, 8), set(0, 12)], [set(0, 10)])
    expect(bare).toMatchObject({ repsOnly: true, unit: 'reps' })
    expect(sessionsOf(bare)).toMatchObject({ best: 12, points: [{ y: 12 }, { y: 10 }] })
  })
})
