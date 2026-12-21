// Shorter rests (density).
//
// Same weight and reps, rest a step shorter after every clean session down to a floor; a clean
// session at the floor earns the next weight and the rest starts over. The rest a session was
// given is the one stamped on its target (target.restSec), which the rest timer runs on too.
// The rest you actually took is not measured: the timer is the honest part, skipping it is on you.

import { defaultRest } from '../../rest-defaults.ts'
import { backOff, raise, toppedOut } from '../lift.ts'
import type { State } from '../../model.ts'
import type { Maybe, Prescription, ProgressionRule, TrainedLift } from '../types.ts'

export const DENSITY_STEP = 15
export const DENSITY_FLOOR = 45
export function densityRestOf(
  S: Maybe<Partial<State>>,
  cfg: Maybe<{ id?: string; restSec?: unknown; restMin?: unknown }>
): { start: number; floor: number } {
  const start = Number(cfg?.restSec) > 0 ? Number(cfg?.restSec) : defaultRest(S, cfg?.id) || 90
  const floor = Math.min(start, Number(cfg?.restMin) > 0 ? Number(cfg?.restMin) : DENSITY_FLOOR)
  return { start, floor }
}

// The rest the last session ran on, between the floor and where it starts.
function restOf({ S, cfg, last }: TrainedLift): { start: number; floor: number; rest: number } {
  const { start, floor } = densityRestOf(S, cfg)
  const had = (last.target?.restSec ?? 0) > 0 ? (last.target.restSec ?? start) : start
  return { start, floor, rest: Math.min(start, Math.max(floor, had)) }
}

// Clean at the shortest rest: the weight goes up and the rest starts over.
function nextWeight(lift: TrainedLift, rest: number, start: number): Prescription {
  const stay = toppedOut(lift, { rest })
  if (stay) return stay
  const { weight, by } = raise(lift)
  return {
    policy: lift.policy,
    kind: 'up',
    weight,
    rest: start,
    why: lift.assisted
      ? ['Clean at your shortest rest. {0} {1} less help, rest back to {2}s.', by, lift.unit, start]
      : ['Clean at your shortest rest. {0} {1} more, rest back to {2}s.', by, lift.unit, start]
  }
}

export const density: ProgressionRule = {
  id: 'density',
  name: 'Shorter rests',
  description:
    'Same weight, a bit less rest each time every set is clean. At your shortest rest the weight goes up and the rest starts over.',
  modes: ['reps'],
  deloadAfter: 3,
  needsLoad: true,
  setting: 'restMin',
  again: lift => ({ rest: restOf(lift).rest }),
  next(lift) {
    const { last, w, stalls, deloadAt, policy } = lift
    const { start, floor, rest } = restOf(lift)
    if (last.ok) {
      const next = rest - DENSITY_STEP
      if (next < floor) return nextWeight(lift, rest, start)
      return {
        policy,
        kind: 'hold',
        weight: w,
        rest: next,
        why: ['Every set clean. Same weight with {0}s less rest: {1}s.', DENSITY_STEP, next]
      }
    }
    if (stalls < deloadAt)
      return {
        policy,
        kind: 'hold',
        weight: w,
        rest,
        why: ['Missed reps last time. Same weight and rest again ({0} of {1} to go).', deloadAt - stalls, deloadAt]
      }
    if (rest >= start) return backOff(lift, { rest: start })
    // Missing reps on short rest is the rest talking, so a stall gives the rest back, not the weight.
    const back = Math.min(start, rest + 2 * DENSITY_STEP)
    return {
      policy,
      kind: 'deload',
      weight: w,
      rest: back,
      why: ['Stuck for {0} sessions. Same weight with more rest: {1}s.', stalls, back]
    }
  }
}
