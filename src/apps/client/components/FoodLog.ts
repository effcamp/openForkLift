// Logging something from your foods (and, later, recipes) the way the add screen logs a search
// result: the amount sheet at the food's own start, into the meal of the hour or the one asked
// for, then back to the day.
import { useUI } from '../store/useUI.ts'
import { diary } from '../store/useFood.ts'
import { t } from '@forklift/core/i18n'
import { mealFor } from '../lib/food-day.ts'
import { mealLabel } from '../lib/food-labels.ts'
import { foodAmountSheet } from './FoodAmountSheet.tsx'
import type { NewEntry, NutritionBasis } from '@forklift/contract/food/types'

export interface Loggable {
  name: string
  brand?: string | null
  basis: NutritionBasis
  start: { amount: number; unit: string }
  /** what the server logs it from: a food or a recipe */
  ref: { foodId: string } | { recipeId: string }
  sourceKind: NewEntry['sourceKind']
}

export function logSheet(
  item: Loggable,
  o: { date: string; meal: string | null; meals: { id: string; name: string }[]; done: () => void }
): void {
  const meal = mealFor(o.meals, o.meal, new Date().getHours())
  foodAmountSheet({
    name: item.name,
    brand: item.brand,
    basis: item.basis,
    amount: item.start.amount,
    unit: item.start.unit,
    meal,
    meals: o.meals,
    action: t('Log'),
    onSave: async c => {
      await diary.add({
        date: o.date,
        mealSlot: c.meal,
        amount: c.amount,
        unit: c.unit,
        sourceKind: item.sourceKind,
        ...item.ref
      })
      const m = o.meals.find(x => x.id === c.meal)
      useUI.getState().toast(m ? t('Added to {0}', mealLabel(m)) : t('Added'))
      o.done()
    }
  })
}
