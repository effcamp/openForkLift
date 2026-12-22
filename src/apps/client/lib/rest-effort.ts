// The effort of the set just done, in one tap under its rest (components/EffortRow.tsx): which set the running rest
// is about, and what there is to pick. The box in the set's row stays the place for half values.
import { effortOf, modeOf, type EffortKind } from '@forklift/core/history'
import { fmtNum } from '@forklift/core/format'
import { isSideSet, isWarmupRow } from '@forklift/core/workout-model'
import type { State } from '@forklift/core/model'
import { effortColor, rirOf, toScale } from './effort.ts'

/** A set of the running workout: its exercise and its row. */
export interface SetRef {
  idx: number
  i: number
}

export interface EffortChoice {
  rir: number
  /** On the profile's scale, "4+" for the easy end. */
  label: string
  on: boolean
  color: string | null
}

const EASY = 4
const CHOICES = [0, 1, 2, 3, EASY]

/**
 * The set a rest belongs to. None when the rows moved under it since (a warm-up put in above), so a tap never lands on
 * another set: it has to be the last one done in its exercise.
 */
export function restSet(
  S: Partial<State>,
  rest: { forIdx?: number; forSet?: number } | null | undefined
): SetRef | null {
  const { forIdx: idx, forSet: i } = rest ?? {}
  if (idx == null || i == null) return null
  const sets = S.active?.entries[idx]?.sets ?? []
  const at = Number(sets[i]?.at) || 0
  return sets.some(s => s.done && (Number(s.at) || 0) > at) ? null : { idx, i }
}

/** What to pick for a set that is done: null for one nobody rates (a warm-up, a hold, cardio, effort switched off). */
export function effortChoices(
  S: Partial<State>,
  { idx, i }: SetRef
): { kind: EffortKind; choices: EffortChoice[] } | null {
  const kind = effortOf(S as State)
  const entry = S.active?.entries[idx]
  const row = entry?.sets[i]
  if (kind === 'none' || !entry || !row?.done || isWarmupRow(row)) return null
  if (modeOf({ ...entry.target, id: entry.id }) !== 'reps') return null
  // Two sides rated apart are no one number.
  const mixed = isSideSet(row) && rirOf(row.sides.L) !== rirOf(row.sides.R)
  const now = mixed ? null : rirOf(row)
  const choices = CHOICES.map(rir => ({
    rir,
    label: rir < EASY ? fmtNum(toScale(kind, rir)) : kind === 'rir' ? `${EASY}+` : `≤${fmtNum(toScale(kind, EASY))}`,
    on: now != null && (rir < EASY ? now === rir : now >= EASY),
    color: effortColor(rir)
  }))
  return { kind, choices }
}
