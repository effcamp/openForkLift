// Food's settings. Inside the API they are the API's own, checked when it starts and handed over with
// useConfig (build.mjs); a job run by itself reads them from its environment. What each may be is in
// src/packages/env/food.ts.
import { loadConfig, text } from '@forklift/env'
import { foodRules, foodShape, type FoodConfig } from '@forklift/env/food'

let current: FoodConfig | null = null
export function config(): FoodConfig {
  current ??= loadConfig('food', foodShape, process.env, { rules: foodRules })
  return current
}
export function useConfig(settings: FoodConfig) {
  current = settings
}
/** Tests change env between cases. */
export function resetConfig() {
  current = null
}

/** What a job (jobs/) needs besides: the database, and where the image keeps the files beside it. */
export const jobConfig = () =>
  loadConfig(
    'food job',
    {
      // Not only postgres://: pglite:<folder> works here too (db/index.ts).
      DATABASE_URL: text().describe('the address of Postgres, like postgres://user:password@db:5432/forklift'),
      NUTRITION_MIGRATIONS: text().optional(),
      NUTRITION_SEED: text().optional(),
    },
    process.env,
  )
