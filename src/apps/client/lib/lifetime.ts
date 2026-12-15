// A small sum for Stats: everything ever logged (workouts, work sets, hours in the gym), with a
// playful size for the total lifted ("about 9 blue whales").
// Pure, from the profile; nothing is stored.
import { doneUnits, workoutDuration } from '@forklift/core/history'
import { isWarmupRow } from '@forklift/core/workout-model'
import { fmtNum } from '@forklift/core/format'
import { t } from '@forklift/core/i18n'
import type { State } from '@forklift/core/model'

type Profile = Partial<State> | null | undefined

// A session longer than this is a timer left running, not training: it would add a day to the hours.
const LONGEST_MS = 6 * 3600e3

/** { workouts, sets, hours } over the whole history. Imported sessions without a clock add no hours. */
export function lifetimeTotals(S: Profile): { workouts: number; sets: number; hours: number } {
  const list = Array.isArray(S?.workouts) ? S.workouts : []
  let sets = 0,
    ms = 0
  for (const w of list) {
    for (const e of w?.entries || []) for (const s of e?.sets || []) if (s && !isWarmupRow(s)) sets += doneUnits(s)
    const d = workoutDuration(w)
    if (d >= 60000 && d <= LONGEST_MS) ms += d
  }
  return { workouts: list.length, sets, hours: ms / 3600e3 }
}

// Things of a known weight, heaviest first, in kg: the line names the first one the total
// reaches. Written without plurals ("12×").
export const LIKENESS: { kg: number; line: (n: number) => string }[] = [
  {
    kg: 150000,
    line: n => (n === 1 ? t('About as heavy as a blue whale.') : t('About {0}× a blue whale.', fmtNum(n)))
  },
  { kg: 6000, line: n => (n === 1 ? t('About as heavy as an elephant.') : t('About {0}× an elephant.', fmtNum(n))) },
  { kg: 1500, line: n => (n === 1 ? t('About as heavy as a car.') : t('About {0}× a car.', fmtNum(n))) },
  { kg: 400, line: n => (n === 1 ? t('About as heavy as a grand piano.') : t('About {0}× a grand piano.', fmtNum(n))) }
]
/** The line for a total in kg, or '' below a grand piano. */
export function likenessOf(kg: number): string {
  for (const l of LIKENESS) {
    const n = Math.floor(kg / l.kg)
    if (n >= 1) return l.line(n)
  }
  return ''
}
