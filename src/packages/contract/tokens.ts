/* What a scoped token can be given (docs/API_TOKENS.md): the API enforces it (services/api/tokens.ts)
 * and the app offers it (lib/api-tokens.ts). */

export const TOKEN_LEVELS = ['off', 'view', 'apply'] as const
export type TokenLevel = (typeof TOKEN_LEVELS)[number]
export type TokenCategory =
  'workouts' | 'plans' | 'bodyweight' | 'measurements' | 'notes' | 'nutrition' | 'reports' | 'health' | 'cycle'

// The categories a token can hold, each with the most it can reach. Photos and the derived trainer
// numbers are not offered: a program has no use for them here. Nutrition is not in the document:
// it is read and logged through the `tokenFood` procedures (trpc/token-food.ts). Nor are problem
// reports (trpc/token-reports.ts), where `apply` closes one. Nor is the health data the phone sends
// (trpc/token-health.ts), which nothing but the phone writes. Cycle tracking is a category of its own:
// somebody who shares their sleep and heart rate has not said yes to that.
export const TOKEN_CATEGORIES: readonly { id: TokenCategory; max: TokenLevel }[] = [
  { id: 'workouts', max: 'apply' },
  { id: 'plans', max: 'apply' },
  { id: 'bodyweight', max: 'apply' },
  { id: 'measurements', max: 'apply' },
  { id: 'notes', max: 'view' },
  { id: 'nutrition', max: 'apply' },
  { id: 'reports', max: 'apply' },
  { id: 'health', max: 'view' },
  { id: 'cycle', max: 'view' }
]

/** Categories an assistant's sign-in starts at off, even when it asks for them: the owner turns them on. */
export const START_OFF: ReadonlySet<TokenCategory> = new Set(['health', 'cycle'])

/** How many days a token can last. 0: until revoked. */
export const TOKEN_DAYS = [7, 30, 90, 365, 0]
