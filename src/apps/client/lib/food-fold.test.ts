import { describe, expect, it } from 'vitest'
import { foldedMeals } from './food-fold.ts'
import type { DiaryEntry } from '@forklift/contract/food/types'

const NAMES = ['Breakfast', 'Lunch', 'Dinner', 'Snacks']
/** A day with this many foods in breakfast, lunch, dinner and snacks. */
const day = (...counts: number[]) =>
  NAMES.map((name, i) => ({
    id: name.toLowerCase(),
    name,
    entries: Array.from({ length: counts[i] ?? 0 }, () => ({}) as DiaryEntry)
  }))

describe('foldedMeals', () => {
  it('folds the meals before the last one with food', () => {
    expect([...foldedMeals(day(2))]).toEqual([])
    expect([...foldedMeals(day(2, 1))]).toEqual(['breakfast'])
    expect([...foldedMeals(day(2, 1, 3))]).toEqual(['breakfast', 'lunch'])
  })
  it('leaves an empty meal as it is', () => {
    expect([...foldedMeals(day(2, 0, 3))]).toEqual(['breakfast'])
    expect([...foldedMeals(day())]).toEqual([])
  })
  it('does not fold a meal because of a snack', () => {
    expect([...foldedMeals(day(2, 0, 0, 1))]).toEqual([])
    expect([...foldedMeals(day(2, 1, 0, 1))]).toEqual(['breakfast'])
  })
  it('keeps a meal open while something planned waits in it', () => {
    expect([...foldedMeals(day(2, 1, 3), id => id === 'lunch')]).toEqual(['breakfast'])
  })
})
