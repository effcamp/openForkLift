import { describe, expect, it } from 'vitest'
import { DEFAULT_FOOD_REMINDERS } from '@forklift/core/food-reminders'
import { dayFrom, kcalOf, macroLines, mealFor, type MealClock } from './food-day.ts'
import { mealLabel } from './food-labels.ts'

const totals = (t: Record<string, number>, flags: Record<string, string> = {}) => ({
  totals: t,
  flags,
  missing: {},
  count: 2
})

describe('macroLines', () => {
  it('reads the four macros against the targets', () => {
    const l = macroLines(totals({ energy: 1500, protein: 90, carbohydrate: 150, fat: 80 }), {
      energy: 2000,
      protein: 120,
      fat: 70
    })
    expect(l.map(x => x.code)).toEqual(['energy', 'protein', 'carbohydrate', 'fat'])
    expect(l[0]).toMatchObject({ value: 1500, target: 2000, share: 0.75, over: false, atLeast: false })
    expect(l[2]).toMatchObject({ value: 150, target: null, share: null })
    expect(l[3]).toMatchObject({ share: 1, over: true })
  })
  it('says a total some foods did not know is a lower bound, and an unknown one is unknown', () => {
    const l = macroLines(totals({ energy: 900 }, { energy: 'partial' }), null)
    expect(l[0]).toMatchObject({ value: 900, atLeast: true, target: null })
    expect(l[1]).toMatchObject({ value: null, atLeast: false })
  })
  it('counts nothing logged as none of the target', () => {
    expect(macroLines(totals({}), { energy: 2000 })[0]).toMatchObject({ value: null, share: 0, over: false })
  })
  it('ignores a target of zero', () => {
    expect(macroLines(totals({ fat: 10 }), { fat: 0 })[3]!.target).toBeNull()
  })
})

describe('days', () => {
  it('takes a real day from the address, else today', () => {
    expect(dayFrom('2026-12-01', '2026-12-14')).toBe('2026-12-01')
    expect(dayFrom(null, '2026-12-14')).toBe('2026-12-14')
    expect(dayFrom('2026-02-30', '2026-12-14')).toBe('2026-12-14')
    expect(dayFrom('yesterday', '2026-12-14')).toBe('2026-12-14')
  })
  it('rounds kcal and keeps the unknown unknown', () => {
    expect(kcalOf({ energy: 111.55 })).toBe(112)
    expect(kcalOf({ protein: 3 })).toBeNull()
  })
})

describe('mealFor', () => {
  const meals = ['breakfast', 'lunch', 'dinner', 'snacks'].map(id => ({ id, name: id }))
  const DAY = '2026-12-21'
  const at = (time: string, reminders: Partial<MealClock['reminders']> = {}): MealClock => ({
    day: DAY,
    time,
    reminders: { ...DEFAULT_FOOD_REMINDERS.meals, ...reminders }
  })
  const byClock = (time: string, of = meals, reminders = {}) => mealFor(of, null, DAY, at(time, reminders))

  it('takes the meal asked for, whatever the time or the day', () => {
    expect(mealFor(meals, 'dinner', DAY, at('08:00'))).toBe('dinner')
    expect(mealFor(meals, 'snacks', '2026-12-20', at('08:00'))).toBe('snacks')
    expect(mealFor([], 'dinner', DAY, at('08:00'))).toBe('dinner') // the day is not read yet
  })
  it('goes by the clock otherwise, and never picks snacks', () => {
    const times = ['00:00', '08:08', '11:59', '12:00', '15:59', '16:00', '19:00', '23:59']
    expect(times.map(t => byClock(t))).toEqual([
      'breakfast',
      'breakfast',
      'breakfast',
      'lunch',
      'lunch',
      'dinner',
      'dinner',
      'dinner'
    ])
    expect(mealFor(meals, 'gone', DAY, at('12:00'))).toBe('lunch')
  })
  it('makes room for a meal reminder that is on', () => {
    const on = (time: string) => ({ on: true, time })
    // one that fits changes nothing
    const usual = { breakfast: on('08:30'), lunch: on('14:00'), dinner: on('20:30') }
    expect(['11:59', '12:00', '15:59', '16:00'].map(t => byClock(t, meals, usual))).toEqual([
      'breakfast',
      'lunch',
      'lunch',
      'dinner'
    ])
    // an early meal starts half an hour before it
    expect(byClock('11:14', meals, { lunch: on('11:45') })).toBe('breakfast')
    expect(byClock('11:15', meals, { lunch: on('11:45') })).toBe('lunch')
    expect(byClock('14:59', meals, { dinner: on('15:30') })).toBe('lunch')
    expect(byClock('15:00', meals, { dinner: on('15:30') })).toBe('dinner')
    // a late one keeps the next waiting for an hour
    expect(byClock('17:29', meals, { lunch: on('16:30') })).toBe('lunch')
    expect(byClock('17:30', meals, { lunch: on('16:30') })).toBe('dinner')
    expect(byClock('12:29', meals, { breakfast: on('11:30') })).toBe('breakfast')
    expect(byClock('17:00', meals, { breakfast: on('17:00') })).toBe('breakfast')
    // one that is off says nothing
    expect(byClock('11:30', meals, { lunch: { on: false, time: '11:00' } })).toBe('breakfast')
  })
  it('knows a renamed meal by its id, and makes do with the meals there are', () => {
    const renamed = [
      { id: 'breakfast', name: 'First snack' },
      { id: 'meal_1', name: 'Before training' },
      { id: 'lunch', name: 'Midi' }
    ]
    expect(byClock('08:00', renamed)).toBe('breakfast')
    expect(byClock('13:00', renamed)).toBe('lunch')
    expect(byClock('20:00', renamed)).toBe('lunch') // no dinner
    expect(byClock('08:00', meals.slice(1))).toBe('lunch') // no breakfast
  })
  it('takes the first that is not for snacks when all meals are of your own', () => {
    const own = [
      { id: 'meal_1', name: 'Night snack' },
      { id: 'meal_2', name: 'Big one' }
    ]
    expect(byClock('13:00', own)).toBe('meal_2')
    expect(byClock('13:00', own.slice(0, 1))).toBe('meal_1')
  })
  it('does not let the clock choose on another day', () => {
    expect(mealFor(meals, null, '2026-12-20', at('19:00'))).toBe('breakfast')
    expect(mealFor(meals, null, '2026-12-22', at('19:00'))).toBe('breakfast')
  })
})

describe('mealLabel', () => {
  it('names the built-in meals and keeps names of your own', () => {
    expect(mealLabel({ id: 'breakfast', name: 'Breakfast' })).toBe('Breakfast')
    expect(mealLabel({ id: 'breakfast', name: 'First meal' })).toBe('First meal')
    expect(mealLabel({ id: 'pre-workout', name: 'Pre-workout' })).toBe('Pre-workout')
  })
})
