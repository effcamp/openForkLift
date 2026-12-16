// Which meals of a diary day fold to one line (components/FoodMealFolded.tsx), so the meal being
// logged is near the top: the ones with food that come before another meal with food.
import { isSnack } from '@forklift/core/food-prefs'
import type { DiaryMeal } from '@forklift/contract/food/types'

/**
 * The ids of the meals that fold. A snack does not fold the meals above it: Snacks is last in the
 * list but eaten at any time, and lunch should not fold while it is still being logged. A meal with
 * something planned still to eat stays open, so the plan is seen.
 */
export function foldedMeals(
  meals: readonly Pick<DiaryMeal, 'id' | 'name' | 'entries'>[],
  isWaiting: (id: string) => boolean = () => false
): Set<string> {
  const last = meals.findLastIndex(m => m.entries.length > 0 && !isSnack(m))
  return new Set(
    meals
      .slice(0, Math.max(0, last))
      .filter(m => m.entries.length > 0 && !isWaiting(m.id))
      .map(m => m.id)
  )
}
