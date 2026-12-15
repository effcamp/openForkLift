// What one meal adds up to, for its card on the Food page (components/FoodMealInfo.tsx): every
// nutrient its foods state, in the order a label lists them. Pure, with tests beside it.
import type { NutrientTotals } from '@forklift/contract/food/types'

/** The nutrients after the four macros, in their groups, with the unit nutrition keeps each in
 *  (src/packages/food/lib/nutrients/registry.ts). */
const GROUPS = [
  {
    id: 'detail',
    items: [
      ['fibre', 'g'],
      ['sugars', 'g'],
      ['starch', 'g'],
      ['saturated_fat', 'g'],
      ['monounsaturated_fat', 'g'],
      ['polyunsaturated_fat', 'g'],
      ['trans_fat', 'g'],
      ['omega3_ala', 'g'],
      ['omega3_epa', 'mg'],
      ['omega3_dha', 'mg'],
      ['cholesterol', 'mg'],
      ['alcohol', 'g'],
      ['caffeine', 'mg'],
      ['creatine', 'g']
    ]
  },
  {
    id: 'minerals',
    items: [
      ['sodium', 'mg'],
      ['potassium', 'mg'],
      ['calcium', 'mg'],
      ['magnesium', 'mg'],
      ['phosphorus', 'mg'],
      ['iron', 'mg'],
      ['zinc', 'mg'],
      ['copper', 'mg'],
      ['manganese', 'mg'],
      ['selenium', 'µg'],
      ['iodine', 'µg']
    ]
  },
  {
    id: 'vitamins',
    items: [
      ['vitamin_a', 'µg'],
      ['vitamin_b1', 'mg'],
      ['vitamin_b2', 'mg'],
      ['vitamin_b3', 'mg'],
      ['vitamin_b5', 'mg'],
      ['vitamin_b6', 'mg'],
      ['vitamin_b7', 'µg'],
      ['vitamin_b9', 'µg'],
      ['vitamin_b12', 'µg'],
      ['vitamin_c', 'mg'],
      ['vitamin_d', 'µg'],
      ['vitamin_e', 'mg'],
      ['vitamin_k', 'µg']
    ]
  }
] as const

/** Under this an amount rounds to 0 as shown (one decimal). */
export const TRACE = 0.05

export type NutrientGroupId = (typeof GROUPS)[number]['id']

export interface NutrientLine {
  code: string
  unit: string
  value: number
  /** some foods did not state it, so the real amount is at least this */
  atLeast: boolean
}

/**
 * The meal's nutrients by group. One that no food states is left out, since unknown is not zero,
 * and so is "at least nothing" (what rounds to zero where some foods did not say). Empty groups go too.
 */
export function nutrientGroups(sum: NutrientTotals): { id: NutrientGroupId; lines: NutrientLine[] }[] {
  return GROUPS.map(g => ({
    id: g.id,
    lines: g.items.flatMap(([code, unit]): NutrientLine[] => {
      const value = sum.totals[code]
      const atLeast = sum.flags[code] === 'partial'
      if (typeof value !== 'number' || (atLeast && value < TRACE)) return []
      return [{ code, unit, value, atLeast }]
    })
  })).filter(g => g.lines.length > 0)
}
