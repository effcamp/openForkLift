import { t } from '@forklift/core/i18n'
import { LB_TO_KG } from '../../lib/recovery.ts'
import { DAY_MS } from '@forklift/core/time'
import type { State } from '@forklift/core/model'

/** One weigh-in (S.bodyweight). */
export interface WeighIn {
  d: string
  w: number
  t?: number
}
/** A number per muscle, by slug. */
export type PerMuscle = Record<string, number>

// The date range buttons under Body weight, and since issue #511 under Exercise progress too.
// In days, 0 = everything.
export const rangeOptions = () => [
  { value: 30, label: '1M' },
  { value: 90, label: '3M' },
  { value: 365, label: '1Y' },
  { value: 0, label: t('All') }
]
// Where a range starts, in ms. Worked out once per pick rather than from each render's clock, so
// the memoised chart arrays below keep their identity (LineChart drops its hover on a new one).
export const rangeStart = (days: number) => (days ? Date.now() - days * DAY_MS : 0)

// The user's own last registered bodyweight, in kg: the body-mass part of a bodyweight
// exercise's load for fatigue and for estimated effort, so both read the same set the same way.
export function profileBodyweightKg(S: State) {
  const entries = (S.bodyweight || []) as WeighIn[]
  if (!entries.length) return null
  const last = entries
    .slice()
    .sort((a, b) => String(a.d).localeCompare(String(b.d)))
    .at(-1)
  if (!last || !(last.w > 0)) return null
  return S.unit === 'lb' ? last.w * LB_TO_KG : last.w
}

export const round1 = (n: unknown) => Math.round((Number(n) || 0) * 10) / 10
