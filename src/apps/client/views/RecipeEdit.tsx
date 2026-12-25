// A recipe (nutrition's recipes/[id] page): the form is components/RecipeEditor.tsx. A new one can
// start from a meal of the diary (?from=meal&meal=dinner&date=YYYY-MM-DD, from the meal's ⋯), with its
// foods at the amounts logged, and can then take their place in that meal (lib/recipe-meal.ts). Opened
// while adding to a meal, the address names that meal too, for the way back (lib/food-tabs.ts): then it
// starts empty, and the meal's foods are only offered.
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useDiaryDay } from '../store/useFood.ts'
import { useShownNames } from '../store/useFoodNames.ts'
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
 * The meal a new recipe is made from, or is only offered: `meal` when any of its foods can go into
 * one, `read` once the day has come. What the recipe starts from is the meal as first read, as the
 * meal changes once the recipe replaces it; one only offered is the meal as it is now, until `hold`.
 */
function useMealFoods(mealId: string, date: string, offered: boolean) {
  const day = useDiaryDay(date)
  const names = useShownNames()
  const m = day?.meals.find(x => x.id === mealId)
  const [first, setFirst] = useState<(MealRecipe & { label: string }) | null>(null)
  const from = first ?? (m ? { ...recipeOfMeal(m.entries, names), label: mealLabel(m) } : null)
  if (from && !first && !offered) setFirst(from)
  const meal = from?.draft.ings.length ? { ...from, entries: m?.entries ?? [], offered } : undefined
  return { meal, read: !!(from ?? day), hold: () => setFirst(from) }
}

/**
 * A new recipe that knows a meal of the diary: made from it, it goes back to that day; written while
 * adding to it, it goes back to `list`, where + logs it into that meal.
 */
function MealRecipeEdit({ mealId, date, list }: { mealId: string; date: string; list: string | null }) {
  const nav = useNavigate()
  const today = todayISO()
  const dayPath = date === today ? '/food' : `/food?date=${date}`
  const back = list ?? dayPath
  const { meal, read, hold } = useMealFoods(mealId, date, !!list)
  return (
    <div className="narrow food">
      <PageHeader back={back} from={list ? t('Recipes') : t('Food')} title={t('New recipe')} />
      {!list && !read && <div className="muted food-loading">{t('Loading…')}</div>}
      {!list && read && !meal && (
        <div className="card food-error">{t('Nothing in that meal can go into a recipe.')}</div>
      )}
      {(list || meal) && (
        <RecipeEditor
          start={null}
          meal={meal}
          save={async (body, _recipe, replace) => {
            if (replace) {
              hold()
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
