// What the phone's supplement and meal reminders say and do (lib/food-reminders.ts).
import { describe, expect, it } from 'vitest'
import { instantAt } from '@forklift/core/time'
import { DEFAULT_FOOD_REMINDERS, type FoodReminderSettings } from '@forklift/core/food-reminders'
import type { DiaryDay, StackItem } from '@forklift/contract/food/types'
import type { OutboxItem } from './food-outbox.ts'
import { doseAmount, foodReminders, reminderMeals, type ReminderInputs } from './food-reminders.ts'

const TZ = 'America/Halifax'
const NOW = instantAt('2026-12-18', '10:00', TZ)

const mag = (over: Partial<StackItem> = {}): StackItem =>
  ({
    id: 'u1',
    supplementId: 's-mag',
    schedule: { times: ['21:30'], days: [], servings: 2 },
    favourite: false,
    countsTowardTotals: true,
    active: true,
    supplement: { id: 's-mag', name: 'Magnesium', brand: null, servingQuantity: 1, servingUnit: 'capsule' },
    today: { doses: [{ time: '21:30', servings: 2, taken: false }], intakeCount: 0 },
    ...over
  }) as unknown as StackItem

const emptyDay = (over: Record<string, unknown[]> = {}): DiaryDay =>
  ({
    date: '2026-12-18',
    meals: ['breakfast', 'lunch', 'dinner', 'snacks'].map(id => ({ id, name: id, entries: over[id] ?? [] }))
  }) as unknown as DiaryDay

const MEALS = ['breakfast', 'lunch', 'dinner', 'snacks'].map(id => ({
  id,
  name: id.charAt(0).toUpperCase() + id.slice(1)
}))

const inputs = (over: Partial<ReminderInputs> = {}): ReminderInputs => ({
  settings: DEFAULT_FOOD_REMINDERS,
  today: '2026-12-18',
  stack: [mag()],
  meals: MEALS,
  mealPlan: [],
  savedMeals: [],
  day: null,
  now: NOW,
  tz: TZ,
  ...over
})

describe('supplement reminders', () => {
  it('name the supplement and its dose, and Take takes that dose of that day', () => {
    const { reminders } = foodReminders(inputs())
    const [r] = reminders
    expect(r).toMatchObject({
      key: 'dose:s-mag:2026-12-18:21:30',
      date: '2026-12-18',
      time: '21:30',
      title: 'Magnesium',
      body: '2 capsules, due at 21:30',
      link: 'forklift://food?open=supplements&date=2026-12-18'
    })
    expect(r?.action).toEqual({
      label: 'Take',
      calls: [
        {
          proc: 'food.intakes.take',
          input: {
            supplementId: 's-mag',
            date: '2026-12-18',
            scheduledTime: '21:30',
            servings: 2,
            key: 'reminder:s-mag:2026-12-18:21:30'
          }
        }
      ]
    })
    expect(r?.check).toEqual({
      proc: 'food.stack.list',
      input: { date: '2026-12-18' },
      kind: 'dose',
      supplementId: 's-mag',
      time: '21:30'
    })
    // every day of the next two weeks
    expect(reminders).toHaveLength(14)
  })
  it('a dose taken today is not reminded and comes off the shade', () => {
    const taken = mag({ today: { doses: [{ time: '21:30', servings: 2, taken: true }], intakeCount: 1 } })
    const { reminders, settled } = foodReminders(inputs({ stack: [taken] }))
    expect(reminders[0]?.date).toBe('2026-12-19')
    expect(settled).toEqual(['dose:s-mag:2026-12-18:21:30'])
  })
  it('put the brand last, where a cut line loses the least', () => {
    const branded = mag({ supplement: { ...mag().supplement, brand: 'Example Labs' } })
    expect(foodReminders(inputs({ stack: [branded] })).reminders[0]?.body).toBe(
      '2 capsules, due at 21:30 · Example Labs'
    )
  })
  it('offers the snooze lengths of its supplement, and none with snooze off', () => {
    const labels = (snooze: number[] | null) =>
      foodReminders(inputs({ stack: [mag({ snooze })] })).reminders[0]?.snooze.map(o => o.label)
    expect(labels(null)).toEqual(['15 min', '30 min', '60 min'])
    expect(labels([60, 30])).toEqual(['30 min', '60 min'])
    expect(labels([])).toEqual([])
  })
  it('names the doses still scheduled, so the phone drops a snoozed one that is not', () => {
    expect(foodReminders(inputs()).scheduled).toEqual(['dose:s-mag:21:30'])
    expect(foodReminders(inputs({ stack: [mag({ active: false })] })).scheduled).toEqual([])
    expect(foodReminders(inputs({ stack: [mag({ schedule: null })] })).scheduled).toEqual([])
    const settings: FoodReminderSettings = { ...DEFAULT_FOOD_REMINDERS, supplements: false }
    expect(foodReminders(inputs({ settings })).scheduled).toEqual([])
  })
  it('none with supplement reminders off', () => {
    const settings: FoodReminderSettings = { ...DEFAULT_FOOD_REMINDERS, supplements: false }
    expect(foodReminders(inputs({ settings })).reminders).toEqual([])
  })
  it('says the dose as the label counts it', () => {
    expect(doseAmount(1, { servingQuantity: 1, servingUnit: 'capsule' })).toBe('1 capsule')
    expect(doseAmount(2, { servingQuantity: 1.5, servingUnit: 'scoop' })).toBe('3 scoops')
    expect(doseAmount(1, { servingQuantity: 5, servingUnit: 'g' })).toBe('5 g')
  })
})

describe('meal reminders', () => {
  const lunchOn: FoodReminderSettings = {
    supplements: false,
    meals: { ...DEFAULT_FOOD_REMINDERS.meals, lunch: { on: true, time: '13:00' } }
  }
  it('without a plan: a plain reminder that opens the meal', () => {
    const { reminders } = foodReminders(inputs({ settings: lunchOn, day: emptyDay() }))
    expect(reminders[0]).toMatchObject({
      key: 'meal:lunch:2026-12-18',
      time: '13:00',
      title: 'Log your lunch',
      body: 'Nothing is logged for lunch yet.',
      link: 'forklift://food?open=add&meal=lunch&date=2026-12-18',
      action: null,
      snooze: [
        { minutes: 15, label: '15 min' },
        { minutes: 30, label: '30 min' },
        { minutes: 60, label: '60 min' }
      ],
      settings: { label: 'Settings', link: 'forklift://food?open=reminders' },
      check: { proc: 'food.diary.day', input: { date: '2026-12-18' }, kind: 'meal', slot: 'lunch' }
    })
  })
  it('with a plan: Log it logs the planned meal as the diary does', () => {
    const mealPlan = [{ id: 'p1', mealId: 'm-oats', slot: 'lunch', days: [5] }]
    const savedMeals = [{ id: 'm-oats', name: 'Oats' }]
    const { reminders } = foodReminders(inputs({ settings: lunchOn, day: emptyDay(), mealPlan, savedMeals }))
    // the 18th is a Friday (5): planned; the 19th is not
    expect(reminders[0]).toMatchObject({
      title: 'Did you have Oats?',
      link: 'forklift://food?date=2026-12-18',
      action: {
        label: 'Log it',
        calls: [
          {
            proc: 'food.savedMeals.log',
            input: { id: 'm-oats', date: '2026-12-18', mealSlot: 'lunch', key: 'reminder:m-oats:2026-12-18:lunch' }
          }
        ]
      }
    })
    expect(reminders[1]?.action).toBeNull()
  })
  it('a planned meal that was deleted is left out', () => {
    const mealPlan = [{ id: 'p1', mealId: 'gone', slot: 'lunch', days: [5] }]
    const { reminders } = foodReminders(inputs({ settings: lunchOn, day: emptyDay(), mealPlan }))
    expect(reminders[0]?.action).toBeNull()
  })
  it('a meal logged today is not reminded today and comes off the shade', () => {
    const day = emptyDay({ lunch: [{ id: 'e1' }] })
    const { reminders, settled } = foodReminders(inputs({ settings: lunchOn, day }))
    expect(reminders[0]?.date).toBe('2026-12-19')
    expect(settled).toEqual(['meal:lunch:2026-12-18'])
  })
  it('names the meals reminded, so the phone drops a snoozed one switched off or taken out of the diary', () => {
    expect(foodReminders(inputs({ settings: lunchOn, day: emptyDay() })).scheduled).toEqual(['meal:lunch'])
    const meals = MEALS.filter(m => m.id !== 'lunch')
    expect(foodReminders(inputs({ settings: lunchOn, day: emptyDay(), meals })).scheduled).toEqual([])
  })
  it('calls a meal by the name you gave it', () => {
    const meals = MEALS.map(m => (m.id === 'lunch' ? { ...m, name: 'Big BBQ' } : m))
    const [r] = foodReminders(inputs({ settings: lunchOn, day: emptyDay(), meals })).reminders
    expect(r).toMatchObject({ title: 'Log your Big BBQ', body: 'Nothing is logged for Big BBQ yet.' })
    expect(reminderMeals(meals).map(m => m.name)).toEqual(['Breakfast', 'Big BBQ', 'Dinner'])
  })
  it("yesterday's meal logged after midnight without a connection ends its snooze", () => {
    const add = (date: string, mealSlot: string) =>
      ({ op: 'add', key: 'k', name: 'Oats', at: NOW, body: { date, mealSlot } }) as unknown as OutboxItem
    const outbox = [add('2026-12-17', 'lunch'), add('2026-12-17', 'snacks'), add('2026-12-18', 'dinner')]
    expect(foodReminders(inputs({ settings: lunchOn, day: emptyDay(), outbox })).settled).toEqual([
      'meal:lunch:2026-12-17'
    ])
  })
})
