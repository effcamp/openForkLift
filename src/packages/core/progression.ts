// Automatic progression (issue #17).
//
// Everything here is a pure function of the workout history. Nothing writes back into a
// finished workout: the log is what happened, and the next prescription is *derived* from
// it every time it is needed. That means changing a policy — or fixing a mistyped set —
// immediately produces the right next target, with no stored counters to drift out of sync.
//
// It replaces a single hard-coded rule ("all reps done → add 2.5") with a small set of named
// policies. The rule that applies is always visible in the app, together with the reason it
// picked this weight, because a suggestion you can't audit is one you stop trusting.
//
// Reading a session honestly is the whole game:
//   · a set checked off with at least its target reps  → hit
//   · a set checked off with fewer reps                → miss (you logged what you got)
//   · a set never checked off                          → miss (it was not performed)
//   · fewer sets than prescribed                       → miss
//   · a set cut for time (cut-sets.ts)                 → neither: the sets done are judged, and when they
//                                                        met their aims the same target comes again
// So a session that fell apart can never advance the load as though it had succeeded.

//
// This file is what the app and the server import. Behind it, in progression/: one file per rule
// (rules/), the steps they share (next.ts, lift.ts), and how a logged session is read (sessions.ts).
// docs/design/PROGRESSION_RULES.md says how to add a rule.

import { modeOf } from './history.ts'
import { defaultIncrement } from './exercises.ts'
import { isPyramid } from './pyramid.ts'
import { prescribe } from './progression/next.ts'
import { RULES, ruleOf } from './progression/rules/index.ts'
import { countStalls, isNewPlan } from './progression/sessions.ts'
import type { ExCfg, Routine, SetMode, State } from './model.ts'
import type { Maybe, Planned, Prescription, ProgState, RoutineRef, SessionRead } from './progression/types.ts'

export type {
  PastSession,
  Planned,
  Prescription,
  PrescriptionKind,
  ProgressionRule,
  SessionRead,
  Why
} from './progression/types.ts'
export { applyPrescription } from './progression/apply.ts'
export { plannedOf, readSession, sessionsFor } from './progression/sessions.ts'
export {
  addStep,
  DEFAULT_SEC_INCREMENT,
  DELOAD_FACTOR,
  DELOAD_FACTOR_MAX,
  DELOAD_FACTOR_MIN,
  deloadFactorOf,
  deloadTarget1RM,
  deloadTo,
  epley1RM,
  isValidDeloadFactor,
  roundToStep,
  selectDeloadCandidate,
  snapWeight,
  stepPlaces,
  stepWeight,
  weightIncrement
} from './progression/steps.ts'
export type { DeloadPick } from './progression/steps.ts'
export { MAX_BW_SETS } from './progression/bodyweight.ts'
export { MAX_TRIPLE_SETS, tripleSetsOf } from './progression/rules/triple.ts'
export { DUP_DAYS, dupDayIndex, dupReps, recentEstimatedMax } from './progression/rules/undulating.ts'
export { DENSITY_FLOOR, DENSITY_STEP, densityRestOf } from './progression/rules/density.ts'
export { LADDER_BOTTOM, LADDER_TOP } from './progression/rules/ladder.ts'
export { ruleOf }
// The default load step lives in exercises.ts (it reads only the catalogue), so history.ts can
// use it too without importing this module; re-exported here, where every caller looks for it.
export { defaultIncrement }

export const POLICIES: string[] = RULES.map(rule => rule.id)

const rulesFor = (mode: SetMode): string[] => RULES.filter(rule => rule.modes.includes(mode)).map(rule => rule.id)
// Which policies can sensibly drive which logging mode.
export const POLICIES_FOR: Record<string, string[] | undefined> & { reps: string[] } = {
  reps: rulesFor('reps'),
  time: rulesFor('time'),
  cardio: rulesFor('cardio')
}

export const POLICY_NAME: Record<string, string> = Object.fromEntries(RULES.map(rule => [rule.id, rule.name]))
export const POLICY_DESC: Record<string, string> = Object.fromEntries(RULES.map(rule => [rule.id, rule.description]))
export const DELOAD_AFTER: Record<string, number | undefined> = Object.fromEntries(
  RULES.map(rule => [rule.id, rule.deloadAfter])
)

// The profile's rule for a reps exercise whose routine sets none (Settings → Fine-tuning,
// `S.progDefault`): linear, the way the app always behaved, unless the lifter picked another.
// Someone who sets every weight by hand picks Off once instead of in every routine.
export const profileRule = (S: Maybe<{ progDefault?: unknown }>): string =>
  typeof S?.progDefault === 'string' && POLICIES_FOR.reps.includes(S.progDefault) ? S.progDefault : 'linear'

// The policy in force for one exercise: its own override, else the routine's default, else
// the mode's default: for reps the profile's (`fallback`, profileRule above), linear without one.
export function policyFor(
  cfg: Maybe<ExCfg>,
  routine: Maybe<{ prog?: unknown }>,
  mode?: string | null,
  fallback: string = 'linear'
): string {
  // Pyramid sets are never progressed: the lifter picks every set's weight (CONTEXT.md).
  if (isPyramid(cfg)) return 'off'
  const m = mode || modeOf(cfg || {})
  const allowed = POLICIES_FOR[m] || ['off']
  const pick = (cfg && cfg.prog) || (routine && routine.prog) || (m === 'reps' ? fallback || 'linear' : 'off')
  return typeof pick === 'string' && allowed.includes(pick) ? pick : 'off'
}

/** Whether a rule's reps climb a range, `repsMin` to `reps`. */
export const climbsRange = (id: string): boolean => ruleOf(id)?.climbsRange === true

/** The rules that can be switched off in Settings: every one for reps but Off itself. */
export const SWITCHABLE_RULES: readonly string[] = POLICIES_FOR.reps.filter(id => id !== 'off')

export const isRuleOff = (S: Maybe<Pick<State, 'rulesOff'>>, id: string): boolean => !!S?.rulesOff?.includes(id)

/**
 * The rules to choose from for exercises of `mode`, without the ones switched off. `current`, the one
 * chosen now, stays in the list. Switching a rule off is about what is offered and nothing else: a
 * routine that uses it goes on as before, so nobody's progression stops because of a setting.
 */
export const offeredRules = (S: Maybe<Pick<State, 'rulesOff'>>, mode: string, current?: string | null): string[] =>
  (POLICIES_FOR[mode] ?? ['off']).filter(id => id === current || !isRuleOff(S, id))

/** Switch a rule off, or on again. Rules this version does not know stay as another device left them. */
export function switchRule(S: Pick<State, 'rulesOff'>, id: string, on: boolean): void {
  const others = (S.rulesOff ?? []).filter(x => x !== id)
  S.rulesOff = on ? others : [...others, id]
}

/** The routines with an exercise that progresses by this rule, its own or its routine's. */
export const routinesOnRule = (S: Pick<State, 'routines' | 'progDefault'>, id: string): Routine[] =>
  (S.routines ?? []).filter(r => r.ex.some(x => policyFor(x, r, modeOf(x), profileRule(S)) === id))

/** Did the routine's sets or reps change since the session that stamped `planned`? `policy`, when given, is the one the exercise progresses by: under double or steady progression a change of sets alone is not a change. */
export const planChanged = (planned: Maybe<Record<string, unknown>>, cfg: Maybe<ExCfg>, policy?: string): boolean =>
  isNewPlan(planned, cfg, ruleOf(policy))

/** How many sessions in a row ended in a miss, counting back from the most recent, as `policy` sees it (progression/sessions.ts countStalls). */
export const stallCount = (sessions: readonly (SessionRead & { planned?: Planned })[], policy?: string): number =>
  countStalls(sessions, ruleOf(policy))

/**
 * The next prescription for one exercise.
 *
 * Returns `{ weight, reps, sec, why, kind }` — `kind` being one of
 * first | up | hold | deload | off, and `why` a translatable template + args so the app can
 * always answer "why this number?". A field the policy has no opinion on comes back
 * undefined and the caller keeps whatever the plan said — for reps, unless the profile starts
 * planned sessions from the last session, in which case the rows keep last time's (see
 * startsFromLast in session-start.ts).
 */
export function nextPrescription(S: ProgState, cfg: ExCfg & { id: string }, routine?: RoutineRef): Prescription {
  const policy = policyFor(cfg, routine, modeOf(cfg), profileRule(S))
  const rule = ruleOf(policy)
  if (!rule || policy === 'off') return { policy, kind: 'off' }
  return prescribe(S, cfg, routine, rule)
}
