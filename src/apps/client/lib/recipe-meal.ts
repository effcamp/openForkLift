// A recipe made from a meal of the diary (a meal's ⋯, Make a recipe): its foods become the
// ingredients at the amounts logged, and one portion of the recipe can then take their place in the
// meal. The server does that in one go (recipes.create with `replace`, packages/food's
// recipes/fromMeal.ts), so the meal is never left half changed. A quick entry or a logged recipe has
// no food to add: it is left out, and stays in the meal.
import { shownName, type Names } from './food-names.ts'
import { isPending } from './food-outbox.ts'
import { ingredientOfEntry, type Ingredient } from './recipe.ts'
import type { RecipeDraft } from './recipe-draft.ts'
import type { DiaryEntry } from '@forklift/contract/food/types'

export interface MealRecipe {
  /** What the editor starts with: one portion is the meal as it was logged. */
  draft: RecipeDraft
  /** Entries that cannot be ingredients (a quick entry, a recipe). */
  skipped: DiaryEntry[]
}

const energyOf = (e: DiaryEntry) => (typeof e.nutrients.energy === 'number' ? e.nutrients.energy : -1)

/** The recipe a meal makes. Each ingredient's key is the entry it came from, so the editor knows what it can replace. */
export function recipeOfMeal(entries: DiaryEntry[], names: Names): MealRecipe {
  const ings: Ingredient[] = []
  const skipped: DiaryEntry[] = []
  const used: DiaryEntry[] = []
  for (const e of entries) {
    const ing = ingredientOfEntry(e, e.id)
    if (ing) {
      ings.push(ing)
      used.push(e)
    } else skipped.push(e)
  }
  // named after its main food, the one with the most energy: a name to change, not to keep
  const main = used.reduce<DiaryEntry | null>((m, e) => (!m || energyOf(e) > energyOf(m) ? e : m), null)
  return {
    draft: {
      name: main ? shownName(names, main.foodId, main.name) : '',
      servings: 1,
      cooked: null,
      from: null,
      ings,
      unplaced: []
    },
    skipped
  }
}

/**
 * The meal's entries a portion of the recipe would take the place of: those whose ingredient is still
 * in it with an amount. Null when one of them was still waiting to be sent, as the server lacks it.
 */
export function replacedEntries(
  ings: Pick<Ingredient, 'key' | 'amount'>[],
  entries: DiaryEntry[]
): DiaryEntry[] | null {
  const kept = ings.filter(i => i.amount && i.amount > 0).map(i => i.key)
  if (kept.some(isPending)) return null
  return entries.filter(e => kept.includes(e.id))
}
