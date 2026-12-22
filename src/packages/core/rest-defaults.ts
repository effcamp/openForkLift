// The rest an exercise takes without one of its own (#165): main lifts 3:00, accessories 1:30,
// and between warm-ups half of what the work sets rest. All three are set in Settings → Workout;
// an exercise's own rests (supersetFlow.ts) win over all of them. Cardio has none: a walk isn't a lift.
//
//   S.restSec           accessories, and what every exercise rested before main lifts had their own
//   S.compoundRestSec   main lifts (lift-kind.ts isMainLift)
//   S.warmupRestSec     between warm-ups: absent for half, WARMUP_REST_LIKE_WORK, 0 for no timer,
//                       else seconds
import { modeOf } from './history.ts'
import { isMainLift } from './lift-kind.ts'
import type { State } from './model.ts'

type Profile = Partial<State> | null | undefined

export const COMPOUND_REST = 180
/** Stored for "Like the work sets". An app from before #165 reads a negative as exactly that. */
export const WARMUP_REST_LIKE_WORK = -1

const seconds = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v) : null

/** The rest after an accessory's sets; 0 is no timer. */
export const accessoryRest = (S: Profile): number => seconds(S?.restSec) ?? 0

/**
 * The rest after a main lift's sets; 0 is no timer. Never picked, it follows the one rest the
 * profile had until now: a timer that is off stays off, and a longer one is not cut short.
 */
export function compoundRest(S: Profile): number {
  const own = seconds(S?.compoundRestSec)
  if (own !== null) return own
  const one = accessoryRest(S)
  return one > 0 ? Math.max(COMPOUND_REST, one) : 0
}

/** The rest after the exercise's work sets when it has none of its own. `cfg`: its settings, which may log it as cardio. */
export function defaultRest(S: Profile, exId: unknown, cfg?: object | null): number {
  const id = typeof exId === 'string' ? exId : undefined
  if (modeOf({ ...cfg, id }) === 'cardio') return 0
  return isMainLift(S, id) ? compoundRest(S) : accessoryRest(S)
}

/** S.warmupRestSec read: 'half' or 'work' (a share of the work rest), or seconds, 0 for no timer. */
export function warmupRestChoice(value: unknown): 'half' | 'work' | number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 'half'
  return value < 0 ? 'work' : Math.round(value)
}

/** The rest between two warm-ups of an exercise whose work sets rest `work` seconds. */
export function warmupRest(value: unknown, work: number): number {
  const choice = warmupRestChoice(value)
  if (choice === 'half') return Math.round(work / 2)
  return choice === 'work' ? work : choice
}
