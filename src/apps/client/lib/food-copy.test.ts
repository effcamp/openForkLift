import { describe, expect, it } from 'vitest'
import { againOf, mealBefore, nextDays, repeatCount, shortNames } from './food-copy.ts'
import type { DiaryDay, DiaryEntry, DiaryMeal } from '@forklift/contract/food/types'

const entry = (name: string) => ({ id: name, name }) as unknown as DiaryEntry
const meal = (id: string, ...names: string[]) => ({ id, name: id, entries: names.map(entry) }) as unknown as DiaryMeal
const day = (...meals: DiaryMeal[]) => ({ meals }) as unknown as DiaryDay

describe('repeat yesterday', () => {
  const before = day(meal('breakfast', 'Eggs', 'Toast'), meal('lunch', 'Rice'))
  it('offers the day before while this day has no food', () => {
    expect(repeatCount(day(meal('breakfast'), meal('lunch')), before)).toBe(3)
  })
  it('offers nothing on a day with food, or after an empty day', () => {
    expect(repeatCount(day(meal('breakfast', 'Skyr')), before)).toBe(0)
    expect(repeatCount(day(meal('breakfast')), day(meal('breakfast')))).toBe(0)
    expect(repeatCount(null, before)).toBe(0)
    expect(repeatCount(day(meal('breakfast')), null)).toBe(0)
  })
})

describe('mealBefore', () => {
  const before = day(meal('breakfast', 'Eggs'), meal('lunch'))
  it('offers the same meal of the day before to an empty meal', () => {
    expect(mealBefore(meal('breakfast'), before)?.entries).toHaveLength(1)
  })
  it('offers nothing to a meal with food, or when that meal was empty too', () => {
    expect(mealBefore(meal('breakfast', 'Skyr'), before)).toBeNull()
    expect(mealBefore(meal('lunch'), before)).toBeNull()
    expect(mealBefore(meal('dinner'), before)).toBeNull()
    expect(mealBefore(meal('breakfast'), null)).toBeNull()
  })
})

describe('shortNames', () => {
  it('keeps the first words of the first names and counts the rest', () => {
    expect(
      shortNames([{ name: 'Eggs, Grade A, Large' }, { name: 'Bananas, raw' }, { name: 'Skyr' }, { name: 'Oats' }])
    ).toBe('Eggs, Bananas +2')
    expect(shortNames([{ name: 'Skyr' }])).toBe('Skyr')
    expect(shortNames([])).toBe('')
  })
})

describe('nextDays', () => {
  it('lists the week after a day, across a month end', () => {
    expect(nextDays('2026-12-29', 4)).toEqual(['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02'])
    expect(nextDays('2026-03-28')).toHaveLength(7)
  })
})

describe('againOf', () => {
  const entry = {
    id: 'e',
    date: '2026-12-14',
    mealSlot: 'dinner',
    amount: 2,
    unit: 'serving:s',
    foodId: 'f',
    recipeId: null,
    name: 'Egg',
    brand: null,
    snapshot: {
      source: 'usda',
      basisUnit: 'g',
      nutrients: { energy: 143 },
      servings: [],
      license: 'CC0-1.0',
      attribution: 'USDA'
    }
  } as unknown as DiaryEntry
  it('logs the same food, amount, meal and day again', () => {
    expect(againOf(entry)).toEqual({
      date: '2026-12-14',
      mealSlot: 'dinner',
      amount: 2,
      unit: 'serving:s',
      sourceKind: 'copy',
      foodId: 'f'
    })
  })
  it('sends the snapshot for a food that is not in the catalogue', () => {
    const a = againOf({ ...entry, foodId: null })
    expect(a.foodId).toBeUndefined()
    expect(a.snapshot).toMatchObject({
      name: 'Egg',
      source: 'usda',
      basisUnit: 'g',
      nutrients: { energy: 143 },
      license: 'CC0-1.0'
    })
  })
})
