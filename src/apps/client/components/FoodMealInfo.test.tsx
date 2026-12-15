// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it } from 'vitest'
import { MealInfo } from './FoodMealInfo.tsx'
import { PENDING } from '../lib/food-outbox.ts'
import type { DiaryEntry, NutrientTotals } from '@forklift/contract/food/types'

const entry = (id: string) => ({ id, name: 'Oats' }) as DiaryEntry
const sum = (totals: NutrientTotals['totals'], flags: NutrientTotals['flags'] = {}): NutrientTotals => ({
  totals,
  flags,
  missing: {},
  count: 1
})

function show(entries: DiaryEntry[], subtotal: NutrientTotals) {
  const host = document.createElement('div')
  act(() => createRoot(host).render(<MealInfo name="Breakfast" entries={entries} subtotal={subtotal} />))
  return host
}
const rows = (host: HTMLElement) =>
  [...host.querySelectorAll('.lrow')].map(r => [
    r.querySelector('.lrow-t')?.textContent,
    r.querySelector('.lrow-v')?.textContent
  ])

describe('a meal’s card', () => {
  it('shows the macros and every nutrient the foods state', () => {
    const host = show(
      [entry('a'), entry('b')],
      sum({ energy: 412.4, protein: 21, carbohydrate: 50, fibre: 7.25, iron: 3.1, copper: 0.01 }, { iron: 'partial' })
    )
    expect(host.querySelector('h3')?.textContent).toBe('Breakfast')
    expect(host.textContent).toContain('2 foods')
    expect([...host.querySelectorAll('.food-amount-macros b')].map(b => b.textContent)).toEqual([
      '412',
      '21',
      '50',
      '–'
    ])
    expect(rows(host)).toEqual([
      ['Fibre', '7.3 g'],
      ['Iron', '≥ 3.1 mg'],
      ['Copper', '< 0.1 mg']
    ])
    expect(host.textContent).toContain('≥ means')
  })

  it('says when a food still waiting to be sent is not counted', () => {
    expect(show([entry(PENDING + 'k')], sum({})).textContent).toContain('not counted yet')
    expect(show([entry('a')], sum({ energy: 1 })).textContent).not.toContain('not counted yet')
  })

  it('says so when the meal is empty', () => {
    expect(show([], sum({})).textContent).toBe('BreakfastNothing logged here yet.')
  })
})
