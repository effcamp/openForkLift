// A recipe (nutrition's recipes/[id] page): the form is components/RecipeEditor.tsx. A new one can
// start from a meal of the diary (?from=meal&meal=dinner&date=YYYY-MM-DD, from the meal's ⋯), with its
// foods at the amounts logged, and can then take their place in that meal (lib/recipe-meal.ts). Opened
// while adding to a meal, the address names that meal too, for the way back (lib/food-tabs.ts): then it
// starts empty, and the meal's foods are only offered.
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

/**
 * A new recipe that knows a meal of the diary: made from it, it goes back to that day; written while
 * adding to it, it goes back to `list`, where + logs it into that meal.
 */
function MealRecipeEdit({ mealId, date, list }: { mealId: string; date: string; list: string | null }) {
  const nav = useNavigate()
  const today = todayISO()
  const dayPath = date === today ? '/food' : `/food?date=${date}`
  const back = list ?? dayPath
  const day = useDiaryDay(date)
  const m = day?.meals.find(x => x.id === mealId)
  // what the recipe starts from is the meal as first read; once replaced, the meal changes under it
  const [first, setFirst] = useState<(MealRecipe & { label: string }) | null>(null)
  if (m && !first) setFirst({ ...recipeOfMeal(m.entries), label: mealLabel(m) })
  const meal = first?.draft.ings.length ? { ...first, entries: m?.entries ?? [] } : undefined
  return (
    <div className="narrow food">
      <PageHeader back={back} from={list ? t('Recipes') : t('Food')} title={t('New recipe')} />
      {!list && !first && !day && <div className="muted food-loading">{t('Loading…')}</div>}
      {!list && !meal && (first || day) && (
        <div className="card food-error">{t('Nothing in that meal can go into a recipe.')}</div>
      )}
      {(list || meal) && (
        <RecipeEditor
          start={null}
          meal={meal}
          offer={!!list}
          save={async (body, _recipe, replace) => {
            if (replace) {
              await createRecipeInMeal(body, { date, mealSlot: mealId, entryIds: replace.map(e => e.id) })
              toast(t('Recipe saved. It is in {0} now.', meal?.label ?? ''))
            } else {
              await createRecipe(body)
              toast(t('Recipe saved'))
            }
            // one that is in the meal now has nothing left to log
            void nav(replace ? dayPath : back, { replace: true })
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
  if (mealId)
    return (
      <MealRecipeEdit
        mealId={mealId}
        date={dayFrom(params.get('date'), todayISO())}
        list={params.get('from') === 'meal' ? null : back}
      />
    )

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
