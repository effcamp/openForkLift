// Your foods, recipes, the catalogue's categories and duplicates: nutrition's handlers in the one API
// (/api/nutrition/v1/foods, apps/nutrition src/app/api/v1/foods). Same transport and errors as
// the diary's calls (lib/food-api.ts).
import { req } from './food-api.ts'
import type { Food, FoodCategory, OwnFoodBody, Recipe, RecipeBody, RecipeDraft } from '../types/food.ts'

const enc = encodeURIComponent
const PAGE = 50

// A change to your foods, for the lists on screen to read them again (an Undo can land after
// the screen that made the change has gone).
const listeners = new Set<() => void>()
export function onLibraryChange(fn: () => void): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}
function changed<T>(v: T): T {
  for (const fn of listeners) fn()
  return v
}

/** The foods you added, newest change first as the server ranks them. */
export async function myFoods(page = 1): Promise<{ items: Food[]; hasMore: boolean }> {
  const r = await req<{ items: Food[]; hasMore: boolean }>(`/foods?mine=true&page=${page}&pageSize=${PAGE}`)
  return { items: r.items ?? [], hasMore: !!r.hasMore }
}

export async function getFood(id: string): Promise<Food> {
  return (await req<{ food: Food }>(`/foods/${enc(id)}`)).food
}

export async function createFood(body: OwnFoodBody): Promise<Food> {
  return changed((await req<{ food: Food }>('/foods', { method: 'POST', body })).food)
}

export async function updateFood(id: string, body: OwnFoodBody): Promise<Food> {
  return changed((await req<{ food: Food }>(`/foods/${enc(id)}`, { method: 'PUT', body })).food)
}

/** Deletes a food you added. Days it was logged on keep their own copy of its values. */
export async function deleteFood(id: string): Promise<void> {
  await req(`/foods/${enc(id)}`, { method: 'DELETE' })
  changed(null)
}

/** A search for a recipe's ingredient: not kept among your recent searches (nutrition's FoodPicker). */
export async function findIngredient(q: string): Promise<Food[]> {
  return (await req<{ items: Food[] }>(`/foods?q=${enc(q)}&pageSize=15`)).items ?? []
}

/** The catalogue's groups with two foods or more, largest first. */
export async function categories(): Promise<FoodCategory[]> {
  return (await req<{ items: FoodCategory[] }>('/foods/categories')).items ?? []
}

export async function foodsInCategory(category: string, page = 1): Promise<{ items: Food[]; hasMore: boolean }> {
  const r = await req<{ items: Food[]; hasMore: boolean }>(`/foods?category=${enc(category)}&page=${page}&pageSize=20`)
  return { items: r.items ?? [], hasMore: !!r.hasMore }
}

/** Foods that look like the same one: the same barcode, or the same name and brand at about the same energy. */
export async function duplicatesOf(id: string): Promise<Food[]> {
  return (await req<{ candidates: Food[] }>(`/foods/${enc(id)}/duplicates`)).candidates ?? []
}

/** Marks a food as a copy of another (it leaves search and lists), or clears that with null. */
export async function markDuplicate(id: string, of: string | null): Promise<Food> {
  return changed(
    (await req<{ food: Food }>(`/foods/${enc(id)}/duplicate`, { method: 'POST', body: { duplicateOf: of } })).food
  )
}

// ------------------------------------------------------------------ recipes --

/** Your recipes, the last changed first, each with its numbers worked out. */
export async function recipes(): Promise<Recipe[]> {
  return (await req<{ items: Recipe[] }>('/recipes')).items ?? []
}

export async function getRecipe(id: string): Promise<Recipe> {
  return (await req<{ recipe: Recipe }>(`/recipes/${enc(id)}`)).recipe
}

export async function createRecipe(body: RecipeBody): Promise<Recipe> {
  return changed((await req<{ recipe: Recipe }>('/recipes', { method: 'POST', body })).recipe)
}

export async function updateRecipe(id: string, body: RecipeBody): Promise<Recipe> {
  return changed((await req<{ recipe: Recipe }>(`/recipes/${enc(id)}`, { method: 'PUT', body })).recipe)
}

/** Deletes a recipe. Days it was logged on keep their own copy of its values. */
export async function deleteRecipe(id: string): Promise<void> {
  await req(`/recipes/${enc(id)}`, { method: 'DELETE' })
  changed(null)
}

/** A recipe page's link, or a pasted list of ingredients, read into a draft with each line matched to a food. Nothing is saved. */
export async function importRecipe(from: { url: string } | { text: string }): Promise<RecipeDraft> {
  return req<RecipeDraft>('/recipes/import', { method: 'POST', body: from })
}
