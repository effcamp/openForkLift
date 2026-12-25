import { describe, expect, it } from 'vitest'
import { enqueueAdd, enqueueUpdate, type OutboxItem } from './food-outbox.ts'
import { refusedText } from './food-refused.ts'
import type { Names } from './food-names.ts'
import type { DiaryEntry, EntryPatch, NewEntry, NutritionBasis } from '@forklift/contract/food/types'

const D = '2026-12-15'
const basis: NutritionBasis = {
  basisUnit: 'g',
  nutrients: {},
  servings: [{ id: 'cup', label: 'cup', quantity: 81, unit: 'g' }],
  defaultServingId: 'cup'
}
const added = (e: Partial<NewEntry>, name: string) => {
  const body: NewEntry = { date: D, mealSlot: 'lunch', amount: 2, unit: 'serving:cup', sourceKind: 'search', ...e }
  return enqueueAdd([], body, name, 'k', basis)
}
const changed = (e: Partial<DiaryEntry>, patch: EntryPatch) =>
  enqueueUpdate([], { id: 'e1', date: D, ...e }, patch, 'k')
/** The one item of a list, in words. */
const said = (list: OutboxItem[], meals?: { id: string; name: string }[], names: Names = new Map()) =>
  list.map(x => refusedText(x, names, meals)).join()

describe('what the server refused', () => {
  it('says the food, its amount, its meal and its day', () => {
    expect(said(added({}, 'Oats'))).toBe('Oats: 2 × cup · Lunch · Tue 15 Dec')
    const own = [{ id: 'm9', name: 'After training' }]
    expect(said(added({ mealSlot: 'm9' }, 'Oats'), own)).toBe('Oats: 2 × cup · After training · Tue 15 Dec')
    expect(said(added({ mealSlot: 'm9' }, 'Oats'))).toBe('Oats: 2 × cup · Tue 15 Dec') // a meal deleted since
  })
  it('says what this person calls the food, also for a change', () => {
    const own: Names = new Map([['f1', { names: ['porridge'], name: 'Oats', brand: null }]])
    expect(said(added({ foodId: 'f1' }, 'Oats'), undefined, own)).toBe('porridge: 2 × cup · Lunch · Tue 15 Dec')
    expect(said(changed({ foodId: 'f1', name: 'Oats' }, { amount: 80, unit: 'g' }), undefined, own)).toBe(
      'A change to porridge: 80 g · Tue 15 Dec'
    )
  })
  it('says the numbers typed into a quick entry', () => {
    const custom = { name: 'Canteen', nutrients: { energy: 650, protein: 25 }, weightG: 300 }
    const x = added({ custom, amount: 1, unit: 'serving' }, 'Canteen')
    expect(said(x)).toBe('Canteen: 650 kcal, Protein 25 g, 300 g · Lunch · Tue 15 Dec')
  })
  it('says a change as one, also without a name from an older version', () => {
    const snapshot = { basisUnit: 'g', nutrients: {}, servings: basis.servings } as unknown as DiaryEntry['snapshot']
    const oats = { name: 'Oats', snapshot }
    expect(said(changed(oats, { amount: 3, unit: 'serving:cup', mealSlot: 'dinner' }))).toBe(
      'A change to Oats: 3 × cup · Dinner · Tue 15 Dec'
    )
    expect(said(changed({}, { amount: 80, unit: 'g' }))).toBe('A change: 80 g · Tue 15 Dec')
  })
})
