// What the rows of an exercise are called: the number on a set, and its name for a screen reader.
import { t } from '@forklift/core/i18n'
import { exOr } from '@forklift/core/exercises'
import { exerciseNameText } from '@forklift/core/format'
import { isWarmupRow } from '@forklift/core/workout-model'
import { nameIn, said } from '../../lib/a11y-name.ts'
import type { SetRow } from '@forklift/core/model'
import type { LiveEntry, Sides } from './types.ts'

/** The number a set row shows: counted per phase (warm-ups and work sets each from 1), and a
 *  timed per-side L/R pair as one set. */
export function setNumberAt(sets: SetRow[], i: number) {
  const s = sets[i]
  const warm = isWarmupRow(s)
  const phaseNum = sets.slice(0, i + 1).filter((x: SetRow) => isWarmupRow(x) === warm).length
  return s?.side ? Math.ceil(phaseNum / 2) : phaseNum
}

export const sideName = (side: unknown): string | null => (side === 'L' ? t('Left') : side === 'R' ? t('Right') : null)

/**
 * The names of one exercise's rows (P4). Every control in a row carries the row's, since each row has
 * the same steppers and fields: "Set 2: Weight (kg)", "Set 2: Reps: Increase".
 */
export interface RowNames {
  /** Several exercises are on screen, so a name says which one it is. */
  several: boolean
  /** The number on the row. An L/R pair of a timed hold reads as one set. */
  numberOf: (i: number) => number
  /** The set by name, for a sheet's title: "Set 2", or "Warm-up" without a number. */
  title: (s: SetRow, i: number) => string
  /** "Set 2", "Set 2 (Left)", and "Warm-up 1" for a warm-up, whose number starts over. */
  set: (s: SetRow, i: number, side?: Sides) => string
  /** A name with the exercise after it, where several are on screen: "Set 1: Reps, Barbell Curl". */
  inEx: (label: string) => string
  inSet: (s: SetRow, i: number, label: string, side?: Sides) => string
  /** A drop or a burst under a row: "Set 2: Drop 1: Reps". */
  inSub: (s: SetRow, i: number, sub: string, label: string, side?: Sides) => string
  done: (s: SetRow, i: number, side?: Sides) => string
}

export function rowNames(
  entries: readonly LiveEntry[],
  entry: LiveEntry,
  entryIdx: number,
  several: boolean
): RowNames {
  const name = exerciseNameText(exOr(entry.id))
  // The same exercise twice in one session (squats, then back-off squats at the end): its place
  // in the session goes with the name, "5. Squat", as the routine editor does it.
  const twice = entries.filter(x => x.id === entry.id).length > 1
  const exercise = said(twice ? `${entryIdx + 1}. ${name}` : name)
  const numberOf = (i: number) => setNumberAt(entry.sets, i)
  const title = (s: SetRow, i: number) => (isWarmupRow(s) ? t('Warm-up') : t('Set {0}', numberOf(i)))
  const set = (s: SetRow, i: number, side?: Sides) => {
    const n = numberOf(i)
    const half = sideName(side ?? s.side)
    if (isWarmupRow(s)) return t('Warm-up {0}', n) + (half ? ` (${half})` : '')
    return half ? t('Set {0} ({1})', n, half) : t('Set {0}', n)
  }
  const inEx = (label: string) => (several ? label + ', ' + exercise : label)
  const inSet = (s: SetRow, i: number, label: string, side?: Sides) => inEx(nameIn(set(s, i, side), label))
  const done = (s: SetRow, i: number, side?: Sides) => {
    if (isWarmupRow(s)) return inSet(s, i, t('Done'), side)
    const half = sideName(side ?? s.side)
    return inEx(half ? t('Set {0} ({1}) done', numberOf(i), half) : t('Set {0} done', numberOf(i)))
  }
  return {
    several,
    numberOf,
    title,
    set,
    inEx,
    inSet,
    inSub: (s, i, sub, label, side) => inSet(s, i, label ? nameIn(sub, label) : sub, side),
    done
  }
}
