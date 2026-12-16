import { describe, expect, it } from 'vitest'
import {
  amountIn,
  cleanDayStart,
  cmFrom,
  drinkIn,
  energyIn,
  energyStep,
  feetInches,
  foodDay,
  glassesMl,
  isProteinMeal,
  kcalFrom,
  mealsChanged,
  mealsToSave,
  mlFrom,
  newMealId,
  prefsOf,
  volumeIn
} from '../food-prefs.ts'

describe('prefsOf', () => {
  it("reads nutrition's user, with metric, kcal and midnight where it says nothing", () => {
    expect(prefsOf(null)).toEqual({ energyUnit: 'kcal', unitSystem: 'metric', dayStartHour: 0 })
    expect(prefsOf({ energyUnit: 'kj', unitSystem: 'imperial', settings: { dayStartHour: 4 } })).toEqual({
      energyUnit: 'kj',
      unitSystem: 'imperial',
      dayStartHour: 4
    })
    expect(prefsOf({ energyUnit: 'cal', unitSystem: 'us', settings: { dayStartHour: 9 } })).toEqual({
      energyUnit: 'kcal',
      unitSystem: 'metric',
      dayStartHour: 0
    })
  })
  it('takes a day start from 1 to 6 hours, anything else is midnight', () => {
    expect([0, 1, 6, 7, -1, 2.5, '3', null].map(cleanDayStart)).toEqual([0, 1, 6, 0, 0, 2, 0, 0])
  })
})

describe('foodDay', () => {
  it('keeps a late snack on the evening before with a day start of 4', () => {
    expect(foodDay(new Date(2026, 11, 15, 1, 30), 4)).toBe('2026-12-14')
    expect(foodDay(new Date(2026, 11, 15, 4, 0), 4)).toBe('2026-12-15')
    expect(foodDay(new Date(2026, 11, 15, 1, 30), 0)).toBe('2026-12-15')
  })
  it('crosses a month and a year', () => {
    expect(foodDay(new Date(2027, 0, 1, 2, 0), 3)).toBe('2026-12-31')
  })
})

describe('energy', () => {
  it('shows kJ and takes kJ back as whole kcal', () => {
    expect(energyIn(100, 'kj')).toBeCloseTo(418.4)
    expect(energyIn(100, 'kcal')).toBe(100)
    expect(kcalFrom(8368, 'kj')).toBe(2000)
    expect(kcalFrom(2000.4, 'kcal')).toBe(2000)
    expect(energyStep('kj')).toBe(200)
    expect(energyStep('kcal')).toBe(50)
  })
})

describe('amounts and volumes', () => {
  it('reads grams and ml as oz and fl oz with imperial', () => {
    expect(amountIn(100, 'g', 'imperial')).toEqual({ value: 3.5, unit: 'oz' })
    expect(amountIn(250, 'ml', 'imperial')).toEqual({ value: 8.5, unit: 'fl oz' })
    expect(amountIn(115.4, 'g', 'metric')).toEqual({ value: 115, unit: 'g' })
    expect(amountIn(2.44, 'ml', 'metric')).toEqual({ value: 2.4, unit: 'ml' })
  })
  it('types drinks in fl oz and keeps ml', () => {
    expect(volumeIn(500, 'imperial')).toBe(17)
    expect(mlFrom(16, 'imperial')).toBe(473)
    expect(volumeIn(330, 'metric')).toBe(330)
    expect(glassesMl('imperial')).toEqual([237, 473])
    expect(glassesMl('metric')).toEqual([250, 500])
  })
  it("reads a day's drinks in litres or fl oz", () => {
    expect(drinkIn(2500, 'metric')).toEqual({ value: 2.5, unit: 'l' })
    expect(drinkIn(750, 'metric')).toEqual({ value: 750, unit: 'ml' })
    expect(drinkIn(2000, 'imperial')).toEqual({ value: 68, unit: 'fl oz' })
  })
  it('turns height into feet and inches and back', () => {
    expect(feetInches(180)).toEqual({ ft: 5, inch: 11 })
    expect(feetInches(182.8)).toEqual({ ft: 6, inch: 0 })
    expect(cmFrom(5, 11)).toBe(180.3)
  })
})

describe('meals', () => {
  const label = (m: { id: string; name: string }) =>
    m.id === 'breakfast' && m.name === 'Breakfast' ? 'Frühstück' : m.name
  const before = [
    { id: 'breakfast', name: 'Breakfast' },
    { id: 'lunch', name: 'Lunch' }
  ]

  it("keeps a built-in meal's own name while it reads as the app shows it, so it follows the language", () => {
    expect(
      mealsToSave(
        [
          { id: 'breakfast', name: 'Frühstück ' },
          { id: 'lunch', name: 'Lunch' }
        ],
        before,
        label
      )
    ).toEqual(before)
    expect(
      mealsChanged(
        [
          { id: 'breakfast', name: 'Frühstück' },
          { id: 'lunch', name: 'Lunch' }
        ],
        before,
        label
      )
    ).toBe(false)
  })
  it('counts every meal but a snack as a protein meal, until chosen otherwise', () => {
    const on = ['Breakfast', 'Lunch', 'Dinner', 'Snacks', 'snacks', 'Afternoon snack'].map(name =>
      isProteinMeal({ name })
    )
    expect(on).toEqual([true, true, true, false, false, false])
    expect(isProteinMeal({ name: 'Snacks', proteinMeal: true })).toBe(true)
    expect(isProteinMeal({ name: 'Lunch', proteinMeal: false })).toBe(false)
  })
  it('does not take a protein meal choice for an edit of the meals', () => {
    const chosen = before.map(m => ({ ...m, proteinMeal: false }))
    expect(mealsChanged(chosen, chosen, label)).toBe(false)
    expect(mealsToSave(chosen, chosen, label)).toEqual(before)
  })
  it('saves a rename, a new meal and a removal', () => {
    const next = mealsToSave(
      [
        { id: 'breakfast', name: 'First meal' },
        { id: 'meal_x', name: ' Pre-workout ' }
      ],
      before,
      label
    )
    expect(next).toEqual([
      { id: 'breakfast', name: 'First meal' },
      { id: 'meal_x', name: 'Pre-workout' }
    ])
    expect(mealsChanged([{ id: 'breakfast', name: 'Frühstück' }], before, label)).toBe(true)
  })
  it('will not save no meal, an empty name, a name over 40 characters or more than ten meals', () => {
    expect(mealsToSave([], before, label)).toBeNull()
    expect(mealsToSave([{ id: 'lunch', name: '  ' }], before, label)).toBeNull()
    expect(mealsToSave([{ id: 'lunch', name: 'x'.repeat(41) }], before, label)).toBeNull()
    expect(
      mealsToSave(
        Array.from({ length: 11 }, (_, i) => ({ id: 'm' + i, name: 'M' })),
        before,
        label
      )
    ).toBeNull()
    expect(
      mealsChanged(
        [
          { id: 'lunch', name: '' },
          { id: 'breakfast', name: 'x' }
        ],
        before,
        label
      )
    ).toBe(true)
  })
  it('makes an id nutrition takes, not one in use', () => {
    const id = newMealId([], 1_000)
    expect(id).toMatch(/^[a-z0-9_-]{1,32}$/)
    expect(newMealId([{ id, name: 'x' }], 1_000)).not.toBe(id)
  })
})
