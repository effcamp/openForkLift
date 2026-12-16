import { describe, expect, it } from 'vitest'
import {
  proteinFeedings,
  proteinMealsOf,
  sessionKcal,
  trainingDay,
  usualStartMinutes,
  workoutMinutes
} from './food-training.ts'

// a session on `d` starting at hh:mm local time, `min` minutes long
const at = (d: string, hh: number, mm = 0, min = 60, more: Record<string, unknown> = {}) => {
  const [y, m, day] = d.split('-').map(Number)
  const start = new Date(y!, m! - 1, day!, hh, mm).getTime()
  return { id: d + hh, d, start, end: start + min * 60_000, ...more }
}
const meal = (protein: number | undefined, n = 1, name = 'Lunch', proteinMeal?: boolean) => ({
  name,
  proteinMeal,
  entries: Array(n).fill({}),
  subtotal: { totals: protein == null ? {} : { protein } }
})

describe('proteinFeedings', () => {
  it('counts the meals with 0.4 g per kg, at least 20 g', () => {
    expect(proteinFeedings([35, 20, 40, 10], 80)).toEqual({ per: 32, count: 2, goal: 4 })
    expect(proteinFeedings([20, 19], 40)).toMatchObject({ per: 20, count: 1 })
  })
  it('falls back on a quarter of the protein target, then 25 g', () => {
    expect(proteinFeedings([40], null, 160).per).toBe(40)
    expect(proteinFeedings([25], null, null).per).toBe(25)
  })
  it('aims at four, or fewer when the diary has fewer meals', () => {
    expect(proteinFeedings([], 80, null, 6).goal).toBe(4)
    expect(proteinFeedings([], 80, null, 3).goal).toBe(3)
    expect(proteinFeedings([], 80, null, 0).goal).toBe(1)
  })
})

describe('proteinMealsOf', () => {
  it('reads the day’s meals, capped at the goal', () => {
    expect(proteinMealsOf([meal(40), meal(40), meal(5, 0)], 80)).toEqual({ per: 32, count: 2, goal: 3 })
    expect(proteinMealsOf([meal(40), meal(40)], 80)).toEqual({ per: 32, count: 2, goal: 2 })
  })
  it('aims at the meals that count, and a big snack fills a dot without raising the goal', () => {
    const day = (snack: number, on?: boolean) => [meal(40), meal(10), meal(40), meal(snack, 1, 'Snacks', on)]
    expect(proteinMealsOf(day(10), 80)).toMatchObject({ count: 2, goal: 3 })
    expect(proteinMealsOf(day(40), 80)).toMatchObject({ count: 3, goal: 3 })
    expect(proteinMealsOf([meal(40), meal(40), meal(40), meal(40, 1, 'Snacks')], 80)).toMatchObject({
      count: 3,
      goal: 3
    })
    expect(proteinMealsOf(day(10, true), 80)).toMatchObject({ count: 2, goal: 4 })
  })
  it('says nothing when no meal counts', () => {
    expect(proteinMealsOf([meal(40, 1, 'Lunch', false)], 80)).toBeNull()
  })
  it('says nothing before a meal is logged, or with nothing to count against', () => {
    expect(proteinMealsOf([meal(undefined, 0)], 80)).toBeNull()
    expect(proteinMealsOf([meal(40)], null, null)).toBeNull()
    expect(proteinMealsOf([meal(40)], null, 120)).toMatchObject({ per: 30, count: 1 })
  })
})

describe('sessionKcal', () => {
  it('is MET 5 by weight and hours, to the nearest 10', () => {
    expect(sessionKcal(60, 80)).toBe(400)
    expect(sessionKcal(45, 72)).toBe(270)
  })
  it('counts three hours at most and needs ten minutes and a weight', () => {
    expect(sessionKcal(300, 80)).toBe(1200)
    expect(sessionKcal(5, 80)).toBeNull()
    expect(sessionKcal(60, null)).toBeNull()
    expect(sessionKcal(null, 80)).toBeNull()
  })
})

describe('workoutMinutes', () => {
  it('reads the clock times', () => {
    expect(workoutMinutes(at('2026-12-01', 17, 0, 52))).toBe(52)
    expect(workoutMinutes({ start: 10 })).toBeNull()
    expect(workoutMinutes({ start: 10, end: 5 })).toBeNull()
    expect(workoutMinutes(at('2026-12-01', 1, 0, 700))).toBeNull()
  })
})

describe('usualStartMinutes', () => {
  it('is the median start, to the quarter hour', () => {
    expect(usualStartMinutes([at('2026-12-01', 17, 5), at('2026-12-03', 17, 20), at('2026-12-05', 18, 40)])).toBe(
      17 * 60 + 15
    )
  })
  it('needs three timed sessions and a habit', () => {
    expect(usualStartMinutes([at('2026-12-01', 17), at('2026-12-03', 17)])).toBeNull()
    expect(
      usualStartMinutes([at('2026-12-01', 6), at('2026-12-02', 7), at('2026-12-03', 19), at('2026-12-04', 20)])
    ).toBeNull()
    expect(usualStartMinutes([at('2026-12-01', 17), at('2026-12-03', 17), { start: 1 }])).toBeNull()
  })
})

describe('trainingDay', () => {
  const history = [at('2026-12-01', 17), at('2026-12-03', 17, 30), at('2026-12-05', 17, 15)]
  const base = { today: '2026-12-08', planned: [] as string[], hasPlan: true, weightKg: 80 }

  it('lists the sessions done that day with their cost, and no plan', () => {
    const w = at('2026-12-08', 7, 0, 45, { name: ' Push ', prs: ['a', 'b'] })
    const d = trainingDay({ ...base, workouts: [...history, w], date: '2026-12-08', planned: ['Push'] })
    expect(d.done).toEqual([{ id: w.id, name: 'Push', minutes: 45, kcal: 300, prs: 2 }])
    expect(d).toMatchObject({ planned: [], rest: false, fuel: false })
  })
  it('names the planned session today with the usual start, and the fuel hint', () => {
    const d = trainingDay({ ...base, workouts: history, date: '2026-12-08', planned: ['Pull'] })
    expect(d).toMatchObject({ done: [], planned: ['Pull'], rest: false, usual: 17 * 60 + 15, fuel: true })
  })
  it('gives another day no usual time', () => {
    const d = trainingDay({ ...base, workouts: history, date: '2026-12-10', planned: ['Pull'] })
    expect(d).toMatchObject({ usual: null, fuel: false })
  })
  it('calls a free day a rest day only when there is a plan', () => {
    expect(trainingDay({ ...base, workouts: [], date: '2026-12-08' }).rest).toBe(true)
    expect(trainingDay({ ...base, workouts: [], date: '2026-12-08', hasPlan: false }).rest).toBe(false)
  })
  it('only learns the habit from the four weeks before', () => {
    const old = [at('2026-10-01', 6), at('2026-10-03', 6), at('2026-10-05', 6)]
    expect(trainingDay({ ...base, workouts: old, date: '2026-12-08', planned: ['Pull'] }).usual).toBeNull()
  })
})
