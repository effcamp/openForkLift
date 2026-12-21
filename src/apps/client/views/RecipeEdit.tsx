// A recipe (nutrition's recipes/[id] page): the form is components/RecipeEditor.tsx. A new one can
// start from a meal of the diary (?meal=dinner&date=YYYY-MM-DD, from the meal's ⋯), with its foods at
// the amounts logged, and can then take their place in that meal (lib/recipe-meal.ts).
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useDiaryDay } from '../store/useFood.ts'
import { useUI } from '../store/useUI.ts'
import { t } from '@forklift/core/i18n'
import { todayISO } from '@forklift/core/format'
import { dayFrom } from '../lib/food-day.ts'
import { mealLabel } from '../lib/food-labels.ts'
import { ONCE, createRecipe, createRecipeInMeal, updateRecipe } from '../lib/food-queries.ts'
import { foodListPath } from '../lib/food-tabs.ts'
import { trpc } from '../lib/query.ts'
import { recipeOfMeal, type MealRecipe } from '../lib/recipe-meal.ts'
import { askDeleteRecipe } from '../components/FoodLibraryMenu.tsx'
import { PageHeader } from '../components/PageHeader.tsx'
import RecipeEditor from '../components/RecipeEditor.tsx'
import './food.css'

const toast = (msg: string) => useUI.getState().toast(msg)

/** A new recipe made from a meal of the diary; it goes back to that day. */
function FromMealEdit({ mealId, date }: { mealId: string; date: string }) {
  const nav = useNavigate()
  const today = todayISO()
  const back = date === today ? '/food' : `/food?date=${date}`
  const day = useDiaryDay(date)
  const m = day?.meals.find(x => x.id === mealId)
  // what the recipe starts from is the meal as first read; once replaced, the meal changes under it
  const [first, setFirst] = useState<(MealRecipe & { label: string }) | null>(null)
  if (m && !first) setFirst({ ...recipeOfMeal(m.entries), label: mealLabel(m) })
  const meal = first && { ...first, entries: m?.entries ?? [] }
  return (
    <div className="narrow food">
      <PageHeader back={back} from={t('Food')} title={t('New recipe')} />
      {!first && !day && <div className="muted food-loading">{t('Loading…')}</div>}
      {(first ? !first.draft.ings.length : !!day) && (
        <div className="card food-error">{t('Nothing in that meal can go into a recipe.')}</div>
      )}
      {meal && meal.draft.ings.length > 0 && (
        <RecipeEditor
          start={null}
          meal={meal}
          save={async (body, _recipe, replace) => {
            if (replace) {
              await createRecipeInMeal(body, { date, mealSlot: mealId, entryIds: replace.map(e => e.id) })
              toast(t('Recipe saved. It is in {0} now.', meal.label))
            } else {
              await createRecipe(body)
              toast(t('Recipe saved'))
            }
            void nav(back, { replace: true })
          }}
        />
      )}
    </div>
  )
}

export default function RecipeEdit() {
  const nav = useNavigate()
  const { id } = useParams<{ id: string }>()
  const [params] = useSearchParams()
  const isNew = !id || id === 'new'
  const back = foodListPath(params, 'recipes')
  const mealId = isNew ? params.get('meal') : null
  const { data: recipe = null, error } = useQuery(
    trpc.food.recipes.get.queryOptions({ id: id ?? '' }, { ...ONCE, enabled: !isNew, select: r => r.recipe })
  )
  if (mealId) return <FromMealEdit mealId={mealId} date={dayFrom(params.get('date'), todayISO())} />

  return (
    <div className="narrow food">
      <PageHeader back={back} from={t('Recipes')} title={isNew ? t('New recipe') : (recipe?.name ?? t('Recipe'))} />
      {error && <div className="card food-error">{error.message}</div>}
      {!isNew && !recipe && !error && <div className="muted food-loading">{t('Loading…')}</div>}
      {(isNew || recipe) && (
        <RecipeEditor
          key={recipe?.id ?? 'new'}
          start={recipe}
          save={async body => {
            // its notes are not in the form (they hold the page it was read from): they stay
            if (recipe) await updateRecipe(recipe.id, { ...body, notes: recipe.notes })
            else await createRecipe(body)
            toast(recipe ? t('Saved') : t('Recipe saved'))
            void nav(back, { replace: true })
          }}
          onDelete={recipe ? () => askDeleteRecipe(recipe.id, () => void nav(back, { replace: true })) : undefined}
        />
      )}
    </div>
  )
}
