import { expect, it } from 'vitest'
import { mealsToLog } from '@forklift/core/food-prefs'
import { loggedDay } from './food-calendar.ts'

const slots = ['Breakfast', 'Lunch', 'Dinner', 'Snacks'].map(name => ({ id: name.toLowerCase(), name }))
const meals = mealsToLog(slots)
const diary = {
  first: '2026-12-10',
  days: {
    '2026-12-10': ['breakfast', 'dinner', 'lunch', 'snacks'],
    '2026-12-12': ['dinner', 'snacks'],
    '2026-12-18': ['lunch']
  }
}
const day = (d: string) => loggedDay(d, '2026-12-16', meals, diary)

it('asks for every meal but the snacks', () => {
  expect(meals.map(m => m.id)).toEqual(['breakfast', 'lunch', 'dinner'])
  expect(mealsToLog([{ id: 'a', name: 'Snack' }])).toHaveLength(1)
})

it('tells a full day from one with a meal missing and one missed', () => {
  expect(day('2026-12-10')?.full).toBe(true)
  expect(day('2026-12-12')).toMatchObject({
    full: false,
    meals: [{ logged: false }, { logged: false }, { logged: true }]
  })
  expect(day('2026-12-11')?.meals.some(m => m.logged)).toBe(false)
})

it('marks nothing before the diary began, nor ahead unless planned', () => {
  expect(day('2026-12-09')).toBeNull()
  expect(day('2026-12-17')).toBeNull()
  expect(day('2026-12-18')?.full).toBe(false)
  expect(loggedDay('2026-12-11', '2026-12-16', meals, undefined)).toBeNull()
})
