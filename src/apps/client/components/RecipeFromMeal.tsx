// A recipe made from a meal of the diary (lib/recipe-meal.ts), in its editor (RecipeEditor.tsx):
// what of the meal was left out, and the choice to put one portion of the recipe in the meal in
// place of its foods. That choice is the person's, off until they turn it on.
import { t } from '@forklift/core/i18n'
import { fmtNum } from '@forklift/core/format'
import { foodsCount } from '../lib/food-labels.ts'
import { replacedEntries } from '../lib/recipe-meal.ts'
import type { Ingredient } from '../lib/recipe.ts'
import type { RecipeDraft } from '../lib/recipe-draft.ts'
import { Row, Section, Switch } from './ui.tsx'
import type { DiaryEntry } from '@forklift/contract/food/types'

/** The meal a new recipe is made from. */
export interface FromMeal {
  /** what the editor starts with */
  draft: RecipeDraft
  /** the meal's name, such as Dinner */
  label: string
  /** its entries as they are now */
  entries: DiaryEntry[]
  /** those that cannot be ingredients */
  skipped: DiaryEntry[]
}

const names = (es: DiaryEntry[]) => es.map(e => e.name).join(', ')

/** Says what of the meal is not in the recipe, and why. */
export function MealSkipped({ meal }: { meal: FromMeal }) {
  if (!meal.skipped.length) return null
  return (
    <p className="muted small food-note">
      {t('Left out: {0}. A recipe or a quick entry cannot go into a recipe.', names(meal.skipped))}
    </p>
  )
}

function replaceNote(meal: FromMeal, replaced: DiaryEntry[] | null, on: boolean, servings: number | null): string {
  if (!replaced)
    return t('Some of its foods are still waiting to be sent. Once they are, the recipe can take their place.')
  if (!replaced.length) return t('Add the meal’s foods to put the recipe in their place.')
  const out = [
    t('One portion of the recipe takes the place of these {0} in {1}.', foodsCount(replaced.length), meal.label)
  ]
  const left = meal.skipped.length
  if (left)
    out.push(left === 1 ? t('{0} stays in it.', names(meal.skipped)) : t('{0} stay in it.', names(meal.skipped)))
  if (on && servings && servings !== 1)
    out.push(t('With {0} portions, the meal counts as just one of them.', fmtNum(servings)))
  return out.join(' ')
}

/** The switch that puts the recipe in the meal instead of its foods. */
export function MealReplace({
  meal,
  ings,
  servings,
  on,
  setOn
}: {
  meal: FromMeal
  ings: Ingredient[]
  servings: number | null
  on: boolean
  setOn: (v: boolean) => void
}) {
  const replaced = replacedEntries(ings, meal.entries)
  const can = !!replaced?.length
  return (
    <Section footer={replaceNote(meal, replaced, on, servings)}>
      <Row title={t('Put it in {0} instead of its foods', meal.label)}>
        <Switch checked={on && can} disabled={!can} onChange={setOn} />
      </Row>
    </Section>
  )
}
