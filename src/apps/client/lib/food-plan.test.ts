import { describe, expect, it } from 'vitest'
import {
  isLogged,
  lastPlanDay,
  newPlanId,
  plannedOn,
  sameDays,
  movePlan,
  shoppingAmount,
  shoppingKey,
  shoppingRange,
  shoppingText,
  skipOn,
  toggleDay,
  withinPlan
} from './food-plan.ts'

const item = (name: string, quantity: number | null, unit: 'g' | 'ml' | null, times = 1) => ({
  name,
  foodId: null,
  unit,
  quantity,
  times
})

describe('plan ahead', () => {
  it('goes a week ahead and no further', () => {
    expect(lastPlanDay('2026-12-28')).toBe('2027-01-04')
    expect(withinPlan('2027-01-04', '2026-12-28')).toBe('2027-01-04')
    expect(withinPlan('2027-01-05', '2026-12-28')).toBe('2026-12-28')
    expect(withinPlan('2026-01-01', '2026-12-28')).toBe('2026-01-01')
  })
  it('shops for tomorrow and the days after, within the plan', () => {
    expect(shoppingRange('2026-12-14', 3)).toEqual({ from: '2026-12-15', to: '2026-12-17' })
    expect(shoppingRange('2026-12-14', 30)).toEqual({ from: '2026-12-15', to: '2026-12-21' })
  })
  it('writes the amounts the way a shop sells them', () => {
    expect(shoppingAmount(item('Oats', 360, 'g'))).toBe('360 g')
    expect(shoppingAmount(item('Milk', 1750, 'ml'))).toBe('1.8 l')
    expect(shoppingAmount(item('Rice', 1200, 'g'))).toBe('1.2 kg')
    expect(shoppingAmount(item('Sandwich', null, null, 2))).toBe('2 ×')
  })
  it('reads ounces, pounds and fl oz with imperial amounts', () => {
    expect(shoppingAmount(item('Oats', 360, 'g'), String, 'imperial')).toBe('12.7 oz')
    expect(shoppingAmount(item('Rice', 1200, 'g'), String, 'imperial')).toBe('2.6 lb')
    expect(shoppingAmount(item('Milk', 1750, 'ml'), String, 'imperial')).toBe('59 fl oz')
    expect(shoppingAmount(item('Sandwich', null, null, 2), String, 'imperial')).toBe('2 ×')
    expect(shoppingText([item('Oats', 360, 'g'), item('Sandwich', null, null, 2)])).toBe(
      '- Oats: 360 g\n- Sandwich: 2 ×'
    )
    expect(shoppingKey(item('Oats', 360, 'g'))).toBe('Oats|g')
  })
})

describe('the meal plan', () => {
  const plan = [
    { id: 'a', mealId: 'oats', slot: 'breakfast', days: [1, 2, 3, 4, 5] },
    { id: 'b', mealId: 'pizza', slot: 'dinner', days: [5] }
  ]
  it('puts saved meals on their weekdays', () => {
    expect(plannedOn(plan, '2026-12-18', '2026-12-14').map(p => p.id)).toEqual(['a', 'b'])
    expect(plannedOn(plan, '2026-12-20', '2026-12-14')).toEqual([])
    expect(plannedOn(undefined, '2026-12-18', '2026-12-14')).toEqual([])
  })
  it('leaves nothing waiting on a day that is over', () => {
    expect(plannedOn(plan, '2026-12-18', '2026-12-18')).toHaveLength(2)
    expect(plannedOn(plan, '2026-12-18', '2026-12-19')).toEqual([])
  })
  it('skips one line on one date, and puts it back', () => {
    const skipped = skipOn(plan, 'a', '2026-12-18', true, '2026-12-16')
    expect(plannedOn(skipped, '2026-12-18', '2026-12-16').map(p => p.id)).toEqual(['b'])
    expect(plannedOn(skipped, '2026-12-17', '2026-12-16').map(p => p.id)).toEqual(['a'])
    expect(skipOn(skipped, 'a', '2026-12-18', true, '2026-12-16')).toEqual(skipped)
    expect(skipOn(skipped, 'a', '2026-12-18', false, '2026-12-16')).toEqual(plan)
  })
  it('forgets the skips of days gone by when another is added', () => {
    const old = skipOn(plan, 'a', '2026-12-15', true, '2026-12-15')
    expect(skipOn(old, 'b', '2026-12-18', true, '2026-12-16').map(p => p.skip)).toEqual([undefined, ['2026-12-18']])
  })
  it('knows a planned meal is eaten once an entry from it sits in that meal', () => {
    expect(isLogged(plan[0]!, [{ savedMealId: 'oats', mealSlot: 'lunch' }])).toBe(false)
    expect(isLogged(plan[0]!, [{ savedMealId: 'oats', mealSlot: 'breakfast' }])).toBe(true)
    expect(isLogged(plan[0]!, [{ mealSlot: 'breakfast' }])).toBe(false)
  })
  it('keeps a line to at least one day', () => {
    expect(toggleDay([1, 3], 2)).toEqual([1, 2, 3])
    expect(toggleDay([1, 3], 3)).toEqual([1])
    expect(toggleDay([3], 3)).toEqual([3])
    expect(sameDays([5, 1], [1, 5])).toBe(true)
    expect(sameDays([1], [1, 5])).toBe(false)
    expect(newPlanId()).toMatch(/^[a-z0-9]{1,12}$/)
  })
})

describe('a plan whose meals leave the diary', () => {
  const plan = [
    { id: 'a', mealId: 'm1', slot: 'breakfast', days: [1] },
    { id: 'b', mealId: 'm2', slot: 'snacks', days: [2], skip: ['2026-12-15'] },
    { id: 'c', mealId: 'm3', slot: 'dinner', days: [3] }
  ]
  it('moves what was in one, on from there when that one leaves too, or drops it', () => {
    expect(movePlan(plan, {})).toEqual(plan)
    expect(movePlan(plan, { breakfast: 'snacks', snacks: 'dinner' }).map(p => p.slot)).toEqual([
      'dinner',
      'dinner',
      'dinner'
    ])
    expect(movePlan(plan, { snacks: null })).toEqual([plan[0], plan[2]])
  })
})
