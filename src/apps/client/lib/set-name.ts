import { t } from '@forklift/core/i18n'
import type { Entry } from '@forklift/core/model'
import { isWarmupRow } from '@forklift/core/workout-model'

/** What the set at `i` is called: numbered the way the workout numbers its rows, warm-ups apart. */
export function setName(e: Entry, i: number): string {
  const s = e.sets[i]
  if (!s) return ''
  const warm = isWarmupRow(s)
  const n = e.sets.slice(0, i + 1).filter(x => isWarmupRow(x) === warm).length
  return warm ? t('Warm-up') + ' ' + n : t('Set {0}', s.side ? Math.ceil(n / 2) : n)
}
