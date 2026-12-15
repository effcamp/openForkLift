import { describe, expect, it } from 'vitest'
import { dayFrom, kcalOf, macroLines, mealFor, shiftDay } from './food-day.ts'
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
  it('steps across months, years and clock changes', () => {
    expect(shiftDay('2026-12-31', 1)).toBe('2027-01-01')
    expect(shiftDay('2026-03-01', -1)).toBe('2026-02-28')
    expect(shiftDay('2026-03-29', 1)).toBe('2026-03-30')
    expect(shiftDay('2026-10-25', -1)).toBe('2026-10-24')
  })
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
  const meals = [{ id: 'breakfast' }, { id: 'lunch' }, { id: 'dinner' }, { id: 'snacks' }]
  it('takes the meal asked for', () => {
    expect(mealFor(meals, 'dinner', 8)).toBe('dinner')
  })
  it('goes by the hour otherwise', () => {
    expect(mealFor(meals, null, 7)).toBe('breakfast')
    expect(mealFor(meals, 'nope', 12)).toBe('lunch')
    expect(mealFor(meals, null, 16)).toBe('snacks')
    expect(mealFor(meals, null, 19)).toBe('dinner')
    expect(mealFor(meals, null, 23)).toBe('snacks')
  })
  it('falls back to the first meal when the usual one is not there', () => {
    expect(mealFor([{ id: 'meal-1' }, { id: 'meal-2' }], null, 8)).toBe('meal-1')
  })
})

describe('mealLabel', () => {
  it('names the built-in meals and keeps names of your own', () => {
    expect(mealLabel({ id: 'breakfast', name: 'Breakfast' })).toBe('Breakfast')
    expect(mealLabel({ id: 'breakfast', name: 'First meal' })).toBe('First meal')
    expect(mealLabel({ id: 'pre-workout', name: 'Pre-workout' })).toBe('Pre-workout')
  })
})
