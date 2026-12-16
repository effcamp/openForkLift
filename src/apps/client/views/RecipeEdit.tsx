// A recipe (nutrition's recipes/[id] page): the form is components/RecipeEditor.tsx.
import { useQuery } from '@tanstack/react-query'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useUI } from '../store/useUI.ts'
import { t } from '@forklift/core/i18n'
import { ONCE, createRecipe, updateRecipe } from '../lib/food-queries.ts'
import { foodListPath } from '../lib/food-tabs.ts'
import { trpc } from '../lib/query.ts'
import { askDeleteRecipe } from '../components/FoodLibraryMenu.tsx'
import { PageHeader } from '../components/PageHeader.tsx'
import RecipeEditor from '../components/RecipeEditor.tsx'
import './food.css'

const toast = (msg: string) => useUI.getState().toast(msg)

export default function RecipeEdit() {
  const nav = useNavigate()
  const { id } = useParams<{ id: string }>()
  const [params] = useSearchParams()
  const isNew = !id || id === 'new'
  const back = foodListPath(params, 'recipes')
  const { data: recipe = null, error } = useQuery(
    trpc.food.recipes.get.queryOptions({ id: id ?? '' }, { ...ONCE, enabled: !isNew, select: r => r.recipe })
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
            if (recipe) await updateRecipe(recipe.id, body)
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
