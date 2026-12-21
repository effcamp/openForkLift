// Which supplement doses and meals the phone reminds you of, and when (core/food-reminders.ts).
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_FOOD_REMINDERS,
  addMinutes,
  cleanFoodReminders,
  dueDoses,
  dueMeals,
  ringsOn,
  snoozeLengths,
  type FoodReminderSettings,
  type ReminderStackItem
} from '../food-reminders.ts'
import { instantAt } from '../time.ts'

const TZ = 'America/Halifax'
// Friday 18 December 2026, 10:00 in Halifax
const NOW = instantAt('2026-12-18', '10:00', TZ)
const W = { today: '2026-12-18', dayStartHour: 0, now: NOW, tz: TZ, days: 3 }

const item = (over: Partial<ReminderStackItem> = {}): ReminderStackItem => ({
  supplementId: 'mag',
  active: true,
  schedule: { times: ['21:30'], days: [], servings: 2 },
  today: { doses: [{ time: '21:30', taken: false }] },
  ...over
})

describe('settings', () => {
  it('supplement reminders start on and meal reminders off, half an hour after the usual meal', () => {
    expect(DEFAULT_FOOD_REMINDERS.supplements).toBe(true)
    expect(DEFAULT_FOOD_REMINDERS.meals).toEqual({
      breakfast: { on: false, time: '08:30' },
      lunch: { on: false, time: '13:00' },
      dinner: { on: false, time: '19:30' }
    })
  })
  it('reads what was kept, and the default for anything it cannot read', () => {
    expect(cleanFoodReminders(null)).toEqual(DEFAULT_FOOD_REMINDERS)
    expect(cleanFoodReminders('x')).toEqual(DEFAULT_FOOD_REMINDERS)
    const kept = cleanFoodReminders({
      supplements: false,
      meals: { lunch: { on: true, time: '13:15' }, dinner: { on: 1, time: '25:00' } }
    })
    expect(kept.supplements).toBe(false)
    expect(kept.meals.lunch).toEqual({ on: true, time: '13:15' })
    expect(kept.meals.dinner).toEqual({ on: false, time: '19:30' })
    expect(kept.meals.breakfast).toEqual(DEFAULT_FOOD_REMINDERS.meals.breakfast)
  })
  it('adds minutes within the day', () => {
    expect(addMinutes('08:00', 30)).toBe('08:30')
    expect(addMinutes('23:50', 30)).toBe('00:20')
    expect(addMinutes('00:10', -30)).toBe('23:40')
  })
})

describe('snooze', () => {
  it('a supplement that says nothing offers every length, and an empty list turns it off', () => {
    expect(snoozeLengths(null)).toEqual([15, 30, 60])
    // from a server older than the setting
    expect(snoozeLengths(undefined)).toEqual([15, 30, 60])
    expect(snoozeLengths([])).toEqual([])
  })
  it('its own lengths come shortest first, once each, without any the app does not know', () => {
    expect(snoozeLengths([60, 15, 60, 7])).toEqual([15, 60])
  })
})

describe('supplement doses', () => {
  it('a daily dose rings at its time today and on the days after', () => {
    const due = dueDoses([item()], W)
    expect(due.map(d => [d.foodDate, d.date, d.time])).toEqual([
      ['2026-12-18', '2026-12-18', '21:30'],
      ['2026-12-19', '2026-12-19', '21:30'],
      ['2026-12-20', '2026-12-20', '21:30']
    ])
    expect(due[0]).toMatchObject({
      kind: 'dose',
      supplementId: 'mag',
      servings: 2,
      at: instantAt('2026-12-18', '21:30', TZ)
    })
  })
  it('one taken today is not reminded, nor a time already gone', () => {
    const taken = item({ today: { doses: [{ time: '21:30', taken: true }] } })
    expect(dueDoses([taken], W).map(d => d.foodDate)).toEqual(['2026-12-19', '2026-12-20'])
    const morning = item({ schedule: { times: ['08:00'], days: [], servings: 1 }, today: { doses: [] } })
    expect(dueDoses([morning], W).map(d => d.foodDate)).toEqual(['2026-12-19', '2026-12-20'])
  })
  it('only on the weekdays of its schedule, never while paused or without a schedule', () => {
    // Saturday the 19th is 6
    const fridays = item({ schedule: { times: ['21:30'], days: [6], servings: 1 } })
    expect(dueDoses([fridays], W).map(d => d.foodDate)).toEqual(['2026-12-19'])
    expect(dueDoses([item({ active: false })], W)).toEqual([])
    expect(dueDoses([item({ schedule: null })], W)).toEqual([])
  })
  it('several supplements and times come soonest first', () => {
    const a = item({ supplementId: 'a', schedule: { times: ['21:30', '12:00'], days: [], servings: 1 } })
    const b = item({ supplementId: 'b', schedule: { times: ['12:00'], days: [], servings: 1 } })
    const due = dueDoses([a, b], { ...W, days: 1 })
    expect(due.map(d => `${d.time} ${d.supplementId}`)).toEqual(['12:00 a', '12:00 b', '21:30 a'])
  })
  it('a dose after midnight on a food day that starts at 4 rings on the next calendar day', () => {
    expect(ringsOn('2026-12-18', '00:30', 4)).toBe('2026-12-19')
    expect(ringsOn('2026-12-18', '04:00', 4)).toBe('2026-12-18')
    const late = item({ schedule: { times: ['00:30'], days: [], servings: 1 }, today: { doses: [] } })
    const due = dueDoses([late], { ...W, dayStartHour: 4, days: 1 })
    expect(due).toHaveLength(1)
    expect(due[0]).toMatchObject({ foodDate: '2026-12-18', date: '2026-12-19', time: '00:30' })
  })
  it('keeps the wall-clock time across a change of the clocks', () => {
    // Halifax goes to summer time on 14 March 2027 at 02:00
    const w = { ...W, today: '2027-03-13', now: instantAt('2027-03-13', '10:00', TZ), days: 2 }
    const due = dueDoses([item({ today: { doses: [] } })], w)
    expect(due.map(d => d.at - instantAt(d.date, '00:00', TZ))).toEqual([
      (21 * 60 + 30) * 60_000,
      // the 14th has an hour fewer before 21:30
      (20 * 60 + 30) * 60_000
    ])
  })
  it('a day that is not one gives nothing', () => {
    expect(dueDoses([item()], { ...W, today: '2026-02-30' })).toEqual([])
  })
})

describe('meals', () => {
  const on: FoodReminderSettings = {
    supplements: true,
    meals: {
      breakfast: { on: false, time: '08:30' },
      lunch: { on: true, time: '13:00' },
      dinner: { on: true, time: '19:30' }
    }
  }
  const base = {
    ...W,
    days: 2,
    meals: ['breakfast', 'lunch', 'dinner', 'snacks'],
    loggedToday: [] as string[],
    planned: () => []
  }
  it('only the meals switched on, every day', () => {
    const due = dueMeals(on, base)
    expect(due.map(d => `${d.foodDate} ${d.slot} ${d.time}`)).toEqual([
      '2026-12-18 lunch 13:00',
      '2026-12-18 dinner 19:30',
      '2026-12-19 lunch 13:00',
      '2026-12-19 dinner 19:30'
    ])
    expect(dueMeals(DEFAULT_FOOD_REMINDERS, base)).toEqual([])
  })
  it('not today for a meal with something logged in it already', () => {
    const due = dueMeals(on, { ...base, loggedToday: ['lunch'] })
    expect(due.map(d => `${d.foodDate} ${d.slot}`)).toEqual([
      '2026-12-18 dinner',
      '2026-12-19 lunch',
      '2026-12-19 dinner'
    ])
  })
  it('not for a meal the diary does not have', () => {
    expect(dueMeals(on, { ...base, meals: ['breakfast', 'dinner'] }).map(d => d.slot)).toEqual(['dinner', 'dinner'])
  })
  it('says what the meal plan puts in the meal that day', () => {
    const planned = (date: string, slot: string) => (date === '2026-12-19' && slot === 'lunch' ? ['oats', 'shake'] : [])
    const due = dueMeals(on, { ...base, planned })
    expect(due.find(d => d.foodDate === '2026-12-19' && d.slot === 'lunch')?.planned).toEqual(['oats', 'shake'])
    expect(due.find(d => d.foodDate === '2026-12-18' && d.slot === 'lunch')?.planned).toEqual([])
  })
})
