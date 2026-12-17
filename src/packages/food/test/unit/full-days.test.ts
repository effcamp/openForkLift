import { describe, expect, it } from 'vitest'
import { dayGaps, expectedMeals, type DiaryDayFacts } from '@/lib/full-days'

const slots = ['Breakfast', 'Lunch', 'Dinner', 'Snacks'].map((name) => ({ id: name.toLowerCase(), name }))
const day = (kcal: number, ...meals: string[]): DiaryDayFacts => ({ kcal, unknown: 0, meals: new Set(meals) })
const three = ['breakfast', 'lunch', 'dinner']
/** `n` days up to 2026-03-07 (the clocks change the day after), each with these meals. */
const before = (n: number, ...meals: string[]) => new Map(Array.from({ length: n }, (_, i) => [new Date(Date.UTC(2026, 2, 7 - i)).toISOString().slice(0, 10), day(2000, ...meals)]))

describe('the meals a day should have', () => {
  it('is every main meal while there is little to go by, never the snacks', () => {
    expect(expectedMeals('2026-03-08', before(6, 'lunch'), slots)).toEqual(three)
  })
  it('leaves out a meal the person hardly ever logs', () => {
    expect(expectedMeals('2026-03-08', before(10, 'lunch', 'dinner'), slots)).toEqual(['lunch', 'dinner'])
  })
})

describe('a fully logged day', () => {
  it('has something in every meal expected of it', () => {
    expect(dayGaps('d', day(2000, ...three), three, undefined, 2400)).toEqual({ open: [], full: true })
    expect(dayGaps('d', day(1500, 'breakfast', 'lunch'), three, undefined, 2400)).toEqual({ open: ['dinner'], full: false })
  })
  it('counts with a meal that was skipped, however light, and not with one nobody remembers', () => {
    const light = day(700, 'breakfast', 'lunch')
    expect(dayGaps('d', light, three, new Map([['dinner', 'skipped']]), 2400)).toEqual({ open: [], full: true })
    expect(dayGaps('d', light, three, new Map([['dinner', 'unknown']]), 2400)).toEqual({ open: [], full: false })
  })
  it('needs known kcal, and enough of them when nothing was explained', () => {
    expect(dayGaps('d', { ...day(2000, ...three), unknown: 1 }, three, undefined, 2400).full).toBe(false)
    expect(dayGaps('d', day(790, ...three), three, undefined, undefined).full).toBe(false)
    expect(dayGaps('d', day(900, ...three), three, undefined, 2400).full).toBe(false)
  })
})
