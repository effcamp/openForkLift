// What went into one logged recipe (issue #308): three potatoes in the mash this time, not four. It
// starts from what that entry was made with, or else from the recipe as it is now. Saved for that
// meal only, or into the recipe as well; other days keep their numbers either way.
import { useQuery } from '@tanstack/react-query'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { diary, useDiaryDay } from '../store/useFood.ts'
import { useUI } from '../store/useUI.ts'
import { t } from '@forklift/core/i18n'
import { foodToday } from '@forklift/core/food-prefs'
import { dayFrom } from '../lib/food-day.ts'
import { ONCE, updateRecipe } from '../lib/food-queries.ts'
import { trpc } from '../lib/query.ts'
import EmptyState from '../components/EmptyState.tsx'
import { LoadError, PageHeader } from '../components/PageHeader.tsx'
import RecipeEditor from '../components/RecipeEditor.tsx'
import './food.css'

export default function EntryRecipe() {
  const nav = useNavigate()
  const { id } = useParams<{ id: string }>()
  const [params] = useSearchParams()
  const today = foodToday()
  const date = dayFrom(params.get('date'), today)
  const back = date === today ? '/food' : `/food?date=${date}`
  const day = useDiaryDay(date)
  const entry = day?.meals.flatMap(m => m.entries).find(e => e.id === id)
  const recipeId = entry?.recipeId
  const {
    data: recipe,
    error,
    refetch
  } = useQuery(
    trpc.food.recipes.get.queryOptions({ id: recipeId ?? '' }, { ...ONCE, enabled: !!recipeId, select: r => r.recipe })
  )
  const made = entry?.snapshot.made
  const start = entry && (made ? { name: entry.name, ...made } : recipe)

  return (
    <div className="narrow food">
      <PageHeader back={back} from={t('Food')} title={entry?.name ?? t('Recipe')} />
      {error && !start && <LoadError error={error} retry={() => void refetch()} />}
      {day && !entry && <EmptyState icon="note" title={t('This is not in your diary any more')} />}
      {!start && !error && (!day || entry) && <div className="muted food-loading">{t('Loading…')}</div>}
      {entry && start && (
        <RecipeEditor
          key={entry.id}
          start={start}
          once={{ recipe: !!recipe }}
          save={async (body, recipeToo) => {
            if (recipeToo && recipe) await updateRecipe(recipe.id, { ...body, name: recipe.name, notes: recipe.notes })
            await diary.remake(entry, body)
            useUI.getState().toast(recipeToo ? t('Saved, and the recipe changed') : t('Saved for this meal'))
            void nav(back, { replace: true })
          }}
        />
      )}
    </div>
  )
}
