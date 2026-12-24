// A recipe being written, kept while the barcode's screen or a new food's form finds one of its
// ingredients (views/FoodBarcode.tsx, views/OwnFood.tsx): they add the food to it and go back, and
// the editor (components/RecipeEditor.tsx) picks up where it was. It is in localStorage, as Android
// may close the app behind its camera. Those screens know they are finding an ingredient from
// `?for=`, the editor's address; it comes back with `?draft=1`.
import { useState } from 'react'
import * as z from 'zod/mini'
import { uid } from '@forklift/core/format'
import { readStored } from './stored.ts'
import { ingredientOf, type Ingredient } from './recipe.ts'
import { useUnsaved } from './unsaved.ts'
import { weightsNow } from '../store/useFoodWeights.ts'
import type { Food } from '@forklift/contract/food/types'

const KEY = 'forklift.food.recipeDraft'
/** A draft older than this is not coming back. */
const KEEP_MS = 6 * 60 * 60_000

const num = z.nullable(z.number())
const Basis = z.looseObject({
  basisUnit: z.enum(['g', 'ml', 'serving']),
  nutrients: z.record(z.string(), z.number())
})
const IngredientShape = z.object({
  key: z.string(),
  foodId: z.string(),
  name: z.string(),
  brand: z.nullable(z.string()),
  basis: Basis,
  amount: num,
  unit: z.string(),
  line: z.optional(z.string())
})
const Draft = z.object({
  to: z.string().check(z.startsWith('/food/')),
  at: z.number(),
  name: z.string(),
  servings: num,
  cooked: num,
  from: z.nullable(z.string()),
  ings: z.array(IngredientShape),
  unplaced: z.array(z.object({ line: z.string(), query: z.string() })),
  changed: z.optional(z.boolean())
})

/** What the editor holds. */
export interface RecipeDraft {
  name: string
  servings: number | null
  cooked: number | null
  /** the recipe page it was read from */
  from: string | null
  ings: Ingredient[]
  unplaced: { line: string; query: string }[]
}
type Kept = RecipeDraft & { to: string; at: number; changed?: boolean | undefined }

/** The editor's address without what says it came back. */
export function editorPath(pathname: string, search: string): string {
  const q = new URLSearchParams(search)
  q.delete('draft')
  const s = q.toString()
  return pathname + (s ? '?' + s : '')
}

/** The address to go back to the editor at `to`, where the draft waits. */
export function backToRecipe(to: string): string {
  const [path, search = ''] = to.split('?')
  const q = new URLSearchParams(search)
  q.set('draft', '1')
  return `${path}?${q.toString()}`
}

/** The editor an ingredient is being found for (`?for=`), or null when the screen logs to the diary. */
export function recipeFor(params: URLSearchParams): string | null {
  const to = params.get('for')
  return to && /^\/food\/(recipes|entry)\//.test(to) ? to : null
}

function keep(d: Kept): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(d))
  } catch {
    // storage blocked: the editor starts over when it comes back
  }
}

/** Keeps what the editor at `to` holds while another screen finds an ingredient. `changed`: some of it is not saved. */
export function leaveRecipe(to: string, d: RecipeDraft, changed = false): void {
  keep({ ...d, to, at: Date.now(), changed })
}

const kept = (to?: string): Kept | null => {
  const d = readStored(Draft, KEY) as Kept | null
  if (!d || Date.now() - d.at > KEEP_MS) return null
  return to === undefined || d.to === to ? d : null
}

/** The draft of the editor at `to`, if one waits for it. It stays until forgetDraft. */
export function draftFor(to: string): RecipeDraft | null {
  const d = kept(to)
  if (!d) return null
  const { to: _to, at: _at, changed: _changed, ...draft } = d
  return draft
}

/** The screen that finds an ingredient for the editor at `to` asks before it is left for good, as the editor does. */
export function useWaitingRecipe(to: string | null): void {
  const [changed] = useState(() => !!to && !!kept(to)?.changed)
  useUnsaved(changed, true)
}

/** Adds a food found for the editor at `to`; false when its draft is gone. */
export function addToDraft(to: string, f: Food): boolean {
  const d = kept(to)
  if (!d) return false
  keep({ ...d, ings: [...d.ings, ingredientOf(f, uid(), undefined, weightsNow().get(f.id))], at: Date.now() })
  return true
}

export function forgetDraft(): void {
  try {
    localStorage.removeItem(KEY)
  } catch {
    // storage blocked
  }
}
