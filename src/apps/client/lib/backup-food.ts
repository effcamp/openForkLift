// One backup for gym and food (#57, §18): the gym's backup file (the profile, as it always was)
// carries the food diary's own export (nutrition's GET /me/export: diary, foods, recipes, targets,
// supplements) under `food`, so one file keeps everything. Food lives on the server, so the food
// part is there only when the server answered. Importing a backup restores the gym part only: the food
// part is not a profile field and is left out of the imported state, and the food on the server stays
// as it is. The import says so (components/backup-restore.ts), until it can restore food too (#502).
import type { PictureFile } from '@forklift/contract/food/types'
import { api } from './api.ts'

export const FOOD_KEY = 'food'

/** Where the food export is downloaded from: everything as JSON, or one CSV (the diary, supplements
 * taken). A file, so it stays a REST route. */
export const exportPath = (kind: 'json' | 'diary' | 'intakes'): string =>
  '/api/nutrition/v1/me/export' + (kind === 'json' ? '' : `?format=csv&kind=${kind}`)

/** The food export, or null when the server could not give it (signed out, offline, an older server). */
export async function foodExport(): Promise<unknown> {
  try {
    return await api(exportPath('json'))
  } catch {
    return null
  }
}

/** The backup's content: the profile, plus the food export when there is one. */
export function withFood<S extends object>(state: S, food: unknown): S | (S & { food: unknown }) {
  return food == null ? state : ({ ...state, [FOOD_KEY]: food } as S & { food: unknown })
}

/** What of the export someone would miss (nutrition's exportUserData): not the words searched for. */
const LISTS = [
  'diary',
  'recipes',
  'savedMeals',
  'contributedFoods',
  'pantry',
  'foodNotes',
  'foodNames',
  'foodPictures',
  'supplementStack',
  'supplementIntakes'
] as const

/** Whether a backup file has food in it: something in at least one of those lists. */
export function holdsFood(state: object): boolean {
  const food = (state as { food?: Partial<Record<(typeof LISTS)[number], unknown>> | null }).food
  return LISTS.some(k => {
    const list = food?.[k]
    return Array.isArray(list) && list.length > 0
  })
}

/** A food's pictures and their small ones, by the export: the profile does not name them. */
export const foodPictureFiles = (state: unknown): PictureFile[] => {
  const list = (state as { food?: { foodPictures?: { file: PictureFile; poster: PictureFile | null }[] } } | null)?.food
    ?.foodPictures
  return Array.isArray(list) ? list.flatMap(p => (p.poster ? [p.poster, p.file] : [p.file])) : []
}

/** A backup read back: the food part is never a field of the profile. */
export function withoutFood<S extends object>(state: S): S {
  if (!(FOOD_KEY in state)) return state
  const { [FOOD_KEY]: _food, ...rest } = state as S & { food?: unknown }
  return rest as S
}
