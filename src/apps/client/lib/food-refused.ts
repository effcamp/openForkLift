// What the server refused, as it was typed: enough to log it again another way (views/Food.tsx).
import { t } from '@forklift/core/i18n'
import { fmtDate, fmtNum } from '@forklift/core/format'
import { amountLabel, basisOf } from './food-amount.ts'
import { MACROS } from './food-day.ts'
import { amountText, energyText, macroLabel, mealLabel } from './food-labels.ts'
import { shownName, type Names } from './food-names.ts'
import { pendingEntry, type OutboxItem } from './food-outbox.ts'
import type { NutritionBasis, QuickEntryBody } from '@forklift/contract/food/types'

/** "650 kcal, Protein 25 g, 300 g": the numbers of a quick entry that were given. */
function quickText({ nutrients, weightG }: QuickEntryBody): string {
  const numbers = MACROS.flatMap(code => {
    const v = nutrients[code]
    if (typeof v !== 'number') return []
    return code === 'energy' ? energyText(v) : `${macroLabel(code)} ${amountText(v, 'g')}`
  })
  return [...numbers, ...(weightG ? [amountText(weightG, 'g')] : [])].join(', ')
}

const NO_BASIS: NutritionBasis = { basisUnit: 'serving', nutrients: {}, servings: [], defaultServingId: null }

/** "Oats: 60 g · Lunch · Tue, 15 Dec", or "A change to Oats: ...". `meals` and `names` (of foods) are the person's own. */
export function refusedText(x: OutboxItem, names: Names, meals: { id: string; name: string }[] = []): string {
  if (x.op === 'delete') return `${t('A change')} · ${fmtDate(x.date, true)}`
  const add = x.op === 'add'
  const { custom, amount, unit, mealSlot, date } = add ? x.body : x.patch
  const name = custom?.name ?? (x.name && shownName(names, add ? x.body.foodId : x.foodId, x.name))
  const what = add ? name : name ? t('A change to {0}', name) : t('A change')
  const basis = add ? basisOf(pendingEntry(x).snapshot) : (x.basis ?? NO_BASIS)
  const much = custom ? quickText(custom) : amount && unit ? amountLabel(basis, amount, unit, fmtNum) : ''
  const meal = mealSlot ? mealLabel(meals.find(m => m.id === mealSlot) ?? { id: mealSlot, name: '' }) : ''
  const where = [much, meal, fmtDate(date ?? (x.op === 'update' ? x.date : ''), true)].filter(Boolean).join(' · ')
  return `${what}: ${where}`
}
