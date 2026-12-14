// One backup for gym and food (#57, §18): the gym's backup file (the profile, as it always was)
// carries the food diary's own export (nutrition's GET /me/export: diary, foods, recipes, targets,
// supplements) under `food`, so one file keeps everything. Food lives on the server, so the food
// part is there only when the server answered. Importing a backup restores the gym part; the food
// part is not a profile field and is left out of the imported state.
import { req } from './food-api.ts'

export const FOOD_KEY = 'food'

/** The food export, or null when the server could not give it (signed out, offline, an older server). */
export async function foodExport(): Promise<unknown> {
  try {
    return await req<unknown>('/me/export')
  } catch {
    return null
  }
}

/** The backup's content: the profile, plus the food export when there is one. */
export function withFood<S extends object>(state: S, food: unknown): S | (S & { food: unknown }) {
  return food == null ? state : ({ ...state, [FOOD_KEY]: food } as S & { food: unknown })
}

/** A backup read back: the food part is never a field of the profile. */
export function withoutFood<S extends object>(state: S): S {
  if (!(FOOD_KEY in state)) return state
  const { [FOOD_KEY]: _food, ...rest } = state as S & { food?: unknown }
  return rest as S
}
