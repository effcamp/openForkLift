import { describe, expect, it, vi } from 'vitest'
import { againOf, copyOnce, mealBefore, nextDays, repeatCount, shortNames } from './food-copy.ts'
import type { DiaryDay, DiaryEntry, DiaryMeal } from '@forklift/contract/food/types'

const entry = (name: string) => ({ id: name, name }) as unknown as DiaryEntry
const meal = (id: string, ...names: string[]) => ({ id, name: id, entries: names.map(entry) }) as unknown as DiaryMeal
const day = (...meals: DiaryMeal[]) => ({ meals, drinks: { entries: [] } }) as unknown as DiaryDay
const drinking = (d: DiaryDay, ...names: string[]) =>
  ({ ...d, drinks: { entries: names.map(entry) } }) as unknown as DiaryDay

describe('repeat yesterday', () => {
  const before = day(meal('breakfast', 'Eggs', 'Toast'), meal('lunch', 'Rice'))
  it('offers the day before while this day has no food', () => {
    expect(repeatCount(day(meal('breakfast'), meal('lunch')), before)).toBe(3)
  })
  it('counts the drinks that come along, and is not offered for drinks alone', () => {
    const today = drinking(day(meal('breakfast')), 'Water')
    expect(repeatCount(today, drinking(before, 'Water', 'Coffee'))).toBe(5)
    expect(repeatCount(today, drinking(day(meal('breakfast')), 'Water'))).toBe(0)
  })
  it('leaves out what the server would not copy: a meal no longer in the settings, food not sent yet', () => {
    const none = day(meal('breakfast'), meal('lunch'))
    expect(repeatCount(none, before, [{ id: 'breakfast' }])).toBe(2)
    expect(repeatCount(none, day(meal('lunch', 'Rice', 'pending:1')), [{ id: 'lunch' }])).toBe(1)
  })
  it('offers nothing on a day with food, or after an empty day', () => {
    expect(repeatCount(day(meal('breakfast', 'Skyr')), before)).toBe(0)
    expect(repeatCount(day(meal('breakfast')), day(meal('breakfast')))).toBe(0)
    expect(repeatCount(null, before)).toBe(0)
    expect(repeatCount(day(meal('breakfast')), null)).toBe(0)
  })
})

describe('a copy asked for twice', () => {
  const whole = { fromDate: '2026-12-14', toDate: '2026-12-15' }
  const lunch = { ...whole, fromMeal: 'lunch', toMeal: 'lunch' }
  const dinner = { ...whole, fromMeal: 'dinner', toMeal: 'dinner' }

  it('is made once while the first runs and right after it, and again on purpose later', async () => {
    vi.useFakeTimers()
    try {
      const make = vi.fn<() => Promise<number>>(() => new Promise(r => setTimeout(() => r(3), 900)))
      const first = copyOnce(whole, make)
      expect(await copyOnce({ ...whole }, make)).toBeNull()
      expect(await copyOnce(lunch, make)).toBeNull() // the day brings it
      void copyOnce({ ...whole, toDate: '2026-12-16' }, make)
      await vi.advanceTimersByTimeAsync(950)
      expect(await first).toBe(3)
      expect(await copyOnce({ ...whole }, make)).toBeNull()
      await vi.advanceTimersByTimeAsync(1000)
      void copyOnce({ ...whole }, make)
      expect(make).toHaveBeenCalledTimes(3)
      await vi.runAllTimersAsync()
    } finally {
      vi.useRealTimers()
    }
  })
  it('leaves other meals alone, and one that failed can be tried again at once', async () => {
    const failing = copyOnce(lunch, () => Promise.reject(new Error('offline')))
    expect(await copyOnce(dinner, async () => 'dinner')).toBe('dinner')
    await expect(failing).rejects.toThrow('offline')
    expect(await copyOnce(lunch, async () => 'lunch')).toBe('lunch')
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
      shortNames(
        [{ name: 'Eggs, Grade A, Large' }, { name: 'Bananas, raw' }, { name: 'Skyr' }, { name: 'Oats' }],
        new Map()
      )
    ).toBe('Eggs, Bananas +2')
    expect(shortNames([{ name: 'Skyr' }], new Map())).toBe('Skyr')
    expect(shortNames([], new Map())).toBe('')
  })
  it('says what this person calls a food', () => {
    const own = new Map([['f1', { names: ['huevos'], name: 'Eggs, Grade A, Large', brand: null }]])
    expect(
      shortNames(
        [
          { name: 'Eggs, Grade A, Large', foodId: 'f1' },
          { name: 'Skyr', foodId: 'f2' }
        ],
        own
      )
    ).toBe('huevos, Skyr')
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
