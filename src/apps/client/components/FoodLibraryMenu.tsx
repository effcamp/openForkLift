// What can be done to a recipe, a saved meal or a food of your own: Edit, Duplicate and Delete behind
// ⋯ in the sheet its row opens (issue #325), so that nothing sits beside the row's + to be hit by
// mistake. The forms' own Delete asks the same question.
import type { MouseEvent, ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useUI } from '../store/useUI.ts'
import { diary } from '../store/useFood.ts'
import { detailsGone, detailsMoved } from '../store/useFoodDetails.ts'
import { namesGone, namesMoved } from '../store/useFoodNames.ts'
import { weightsGone, weightsMoved } from '../store/useFoodWeights.ts'
import { t } from '@forklift/core/i18n'
import { createFood, createRecipe, deleteFood, deleteRecipe } from '../lib/food-queries.ts'
import { bodyFromForm, formFromFood } from '../lib/own-food.ts'
import { trpc } from '../lib/query.ts'
import { ingredientsOf, recipeBody } from '../lib/recipe.ts'
import { confirmSheet, menuPopover } from '../sheets.tsx'
import Icon from './Icon.tsx'
import type { Food, Recipe, SavedMeal } from '@forklift/contract/food/types'

/** What ⋯ offers; one left out is not there. */
export interface ItemActions {
  onEdit?: (() => void) | undefined
  onDuplicate?: (() => void) | undefined
  /** takes it off the pantry's list */
  onForget?: (() => void) | undefined
  onDelete?: (() => void) | undefined
}

/** ⋯ at the top of a sheet. Each action is done with the sheet, so it closes first. */
export function MoreButton({
  name,
  close,
  onEdit,
  onDuplicate,
  onForget,
  onDelete
}: ItemActions & { name: string; close: () => void }) {
  if (!(onEdit ?? onDuplicate ?? onForget ?? onDelete)) return null
  const then = (fn: () => void) => () => {
    close()
    fn()
  }
  const label = t('More for {0}', name)
  return (
    <button
      type="button"
      className="iconbtn"
      aria-label={label}
      aria-haspopup="dialog"
      onClick={(e: MouseEvent<HTMLButtonElement>) =>
        menuPopover(e.currentTarget, label, [
          onEdit && { icon: 'pencil', label: t('Edit'), onClick: then(onEdit) },
          onDuplicate && { icon: 'copy', label: t('Duplicate'), onClick: then(onDuplicate) },
          onForget && { icon: 'xmark', label: t('Remove from the pantry'), onClick: then(onForget) },
          onDelete && { icon: 'trash', label: t('Delete'), danger: true, onClick: then(onDelete) }
        ])
      }
    >
      <Icon name="more" />
    </button>
  )
}

const toast = (msg: string, opts?: { action?: string; onAction?: () => void }) => useUI.getState().toast(msg, opts)
const says = (e: unknown) => toast((e as Error).message)

/** Asks, deletes, and then says so. */
const askDelete = (title: string, message: ReactNode, run: () => Promise<unknown>, done?: () => void) =>
  confirmSheet({
    title,
    message,
    confirmText: t('Delete'),
    danger: true,
    onConfirm: async () => {
      try {
        await run()
        toast(t('Deleted'))
        done?.()
      } catch (e) {
        says(e)
      }
    }
  })

export const askDeleteRecipe = (id: string, done?: () => void) =>
  askDelete(t('Delete this recipe?'), t('Days you logged it on keep their numbers.'), () => deleteRecipe(id), done)

/** The recipes a food is in, by name; the first few of many. */
function InRecipes({ foodId }: { foodId: string }) {
  const { data = [] } = useQuery(
    trpc.food.recipes.list.queryOptions(undefined, {
      select: r => r.items.filter(x => x.ingredients.some(i => i.foodId === foodId)).map(x => x.name)
    })
  )
  if (!data.length) return null
  const names = data.slice(0, 3).join(', ')
  return (
    <p>
      {data.length > 3
        ? t('It is in {0} and {1} more of your recipes. They keep it with its numbers.', names, data.length - 3)
        : t('It is in {0}. Recipes keep it with its numbers.', names)}
    </p>
  )
}

/** One's own version of a catalogue food gives its place, its note and its pictures back to that one. */
export const askDeleteFood = (f: Food, done?: () => void) =>
  askDelete(
    f.copyOf ? t('Delete your version?') : t('Delete this food?'),
    <>
      {f.copyOf
        ? t('The food as it was before comes back, with your note and pictures. Days you logged keep their numbers.')
        : t('It leaves your foods and search, with its note and pictures. Days you logged it on keep their numbers.')}
      <InRecipes foodId={f.id} />
    </>,
    async () => {
      await deleteFood(f)
      if (f.copyOf) {
        detailsMoved(f.id, f.copyOf)
        weightsMoved(f.id, f.copyOf)
        namesMoved(f.id, f.copyOf)
      } else {
        detailsGone(f.id)
        weightsGone(f.id)
        namesGone(f.id)
      }
    },
    done
  )
export const askDeleteMeal = (m: SavedMeal, done?: () => void) =>
  askDelete(
    t('Delete the saved meal “{0}”?', m.name),
    t('Days you logged it on keep their foods.'),
    () => diary.removeMeal(m.id),
    done
  )

/** "Chili (copy)", within what the server takes as a name. */
export const copyName = (name: string, max: number): string => {
  const end = ' ' + t('(copy)')
  return name.slice(0, max - end.length).trimEnd() + end
}

/** Makes the copy and offers to open it: it was made to be changed. */
async function duplicated(make: () => Promise<string>, edit: (id: string) => void) {
  try {
    const id = await make()
    toast(t('Duplicated'), { action: t('Edit'), onAction: () => edit(id) })
  } catch (e) {
    says(e)
  }
}

type Edit = (id: string) => void

export function recipeActions(r: Recipe, edit: Edit): ItemActions {
  const copy = async () =>
    (
      await createRecipe(
        recipeBody(copyName(r.name, 120), r.servings, r.cookedWeightG ?? null, ingredientsOf(r), r.notes)
      )
    ).id
  return {
    onEdit: () => edit(r.id),
    onDuplicate: () => void duplicated(copy, edit),
    onDelete: () => askDeleteRecipe(r.id)
  }
}

export const mealActions = (m: SavedMeal, edit: Edit): ItemActions => ({
  onEdit: () => edit(m.id),
  onDuplicate: () => void duplicated(() => diary.duplicateMeal(m.id, copyName(m.name, 80)), edit),
  onDelete: () => askDeleteMeal(m)
})

/** A barcode names one product, so the copy has none. */
export const ownFoodActions = (f: Food, edit: Edit): ItemActions => ({
  onEdit: () => edit(f.id),
  onDuplicate: () =>
    void duplicated(
      async () =>
        (
          await createFood(
            bodyFromForm({ ...formFromFood(f), name: copyName(f.name, 200), barcode: null }, t('serving'), f)
          )
        ).id,
      edit
    ),
  onDelete: () => askDeleteFood(f)
})
