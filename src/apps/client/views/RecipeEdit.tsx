// A recipe (nutrition's recipes/[id] page): the form is components/RecipeEditor.tsx.
import { useQuery } from '@tanstack/react-query'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useUI } from '../store/useUI.ts'
import { t } from '@forklift/core/i18n'
import { ONCE, createRecipe, deleteRecipe, updateRecipe } from '../lib/food-queries.ts'
import { trpc } from '../lib/query.ts'
import { confirmSheet } from '../sheets.tsx'
import Icon from '../components/Icon.tsx'
import RecipeEditor from '../components/RecipeEditor.tsx'
import './food.css'

const toast = (msg: string) => useUI.getState().toast(msg)

export default function RecipeEdit() {
  const nav = useNavigate()
  const { id } = useParams<{ id: string }>()
  const [params] = useSearchParams()
  const isNew = !id || id === 'new'
  const back = '/food/add?' + (params.toString() || 'view=recipes')
  const { data: recipe = null, error } = useQuery(
    trpc.food.recipes.get.queryOptions({ id: id ?? '' }, { ...ONCE, enabled: !isNew, select: r => r.recipe })
  )

  const remove = (recipeId: string) =>
    confirmSheet({
      title: t('Delete this recipe?'),
      message: t('Days you logged it on keep their numbers.'),
      confirmText: t('Delete'),
      danger: true,
      onConfirm: async () => {
        try {
          await deleteRecipe(recipeId)
          toast(t('Deleted'))
          void nav(back, { replace: true })
        } catch (e) {
          toast((e as Error).message)
        }
      }
    })

  return (
    <div className="narrow food">
      <div className="hdr">
        <button type="button" className="iconbtn" data-back={back} onClick={() => nav(back)} aria-label={t('Recipes')}>
          <Icon name="chevronLeft" />
        </button>
        <div style={{ flex: 1, marginInlineStart: 12 }}>
          <h1>{isNew ? t('New recipe') : (recipe?.name ?? t('Recipe'))}</h1>
        </div>
      </div>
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
          onDelete={recipe ? () => remove(recipe.id) : undefined}
        />
      )}
    </div>
  )
}
