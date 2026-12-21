// What the progression rules read and answer. The rules themselves are in rules/.

import type { ExCfg, SetMode, State } from '../model.ts'

export type Maybe<T> = T | null | undefined
/** The part of the profile progression reads. */
export type ProgState = Partial<State>
export type RoutineRef = Maybe<{ id?: string; prog?: unknown }>
/** A translatable template and its arguments: why the app picked this number. */
export type Why = [string, ...(string | number)[]]
export type PrescriptionKind = 'first' | 'up' | 'hold' | 'deload' | 'off' | 'ladder'
/** The next prescription for one exercise (nextPrescription); a field left out is the plan's. */
export interface Prescription {
  policy: string
  kind: PrescriptionKind
  weight?: number
  reps?: number
  sets?: number
  sec?: number
  rest?: number
  rowReps?: number[]
  dup?: number
  next?: string
  target1RM?: number | null
  deloadFactor?: number
  why?: Why
}
/** One logged session as a policy judges it (sessions.ts readSession); `reps` and the rest are for rep work, `held` and `best` for holds. */
export interface SessionRead {
  mode: SetMode
  target: ExCfg
  goal: number
  weight: number
  ok: boolean
  held?: number[]
  best?: number
  reps?: number[]
  count?: number
  low?: number
  amrap?: number
  /** The effort of the first rated set, as RPE. */
  rpe?: number
  /** Planned rows that are not there because their sets were cut (cut-sets.ts). */
  cut?: number
  /** Sets were cut and the ones done met their aims: neither a hit nor a miss (next.ts sameAgain). */
  neutral?: true
  /** Neutral because the workout was short on time: its numbers are the ones it asked for (sessions.ts readShort). */
  short?: true
}
/** A session of one exercise, with the day, the routine it came from and the plan it was built from (sessionsFor). */
export interface PastSession extends SessionRead {
  d: string
  rid?: string
  planned?: Planned
}
/** What a routine's exercise asks for, stamped on each entry (plannedOf). */
export type Planned = ExCfg

/** Everything a rule may look at for one exercise (lift.ts liftOf): its plan, what it can be loaded with, and its history. */
export interface Lift {
  S: ProgState
  cfg: ExCfg & { id: string }
  routine: RoutineRef
  /** The rule's id, stamped on each answer. */
  policy: string
  mode: SetMode
  unit: string
  /** The load step, or the seconds step of a hold. */
  inc: number
  /** An assistance machine: less help is harder. */
  assisted: boolean
  /** The weights the lifter owns for it, when the profile lists them. */
  owned: readonly number[] | null
  /** The routine's sessions of it, oldest first, or the exercise's whole history when the routine has none. */
  sessions: PastSession[]
}
/** A lift with at least one session to go on. */
export interface TrainedLift extends Lift {
  last: PastSession
  /** The weight of the last session. */
  w: number
  /** How many sessions in a row fell short, and how many of those the rule allows before a deload. */
  stalls: number
  deloadAt: number
}
/** Why a plan starts over, and what with (lift.ts restartOf). */
export interface Restart {
  why: Why
  /** The weight to open at; empty when neither the history nor the plan has one. */
  held: { weight?: number }
  /** The plan's own new weight was taken, so reps start at the bottom of a range. */
  newWeight: boolean
}

/**
 * One way of progressing an exercise. A rule is one object in a file of its own in rules/, listed in
 * rules/index.ts: nothing else in the app or the server knows a rule by name. `next` is the rule; the
 * optional parts are for where it differs from what every rule does (next.ts).
 */
export interface ProgressionRule {
  /** Saved in routines and profiles: never change or reuse one. */
  id: string
  name: string
  description: string
  /** The kinds of exercise it can drive. */
  modes: readonly SetMode[]
  /** Sessions in a row that may fall short before it backs off; 3 when left out. */
  deloadAfter?: number
  /** Reps climb from `repsMin` to `reps`, so the editor and the API take both. */
  climbsRange?: boolean
  /** Only for an exercise with a weight: not offered for bodyweight work with nothing added. */
  needsLoad?: boolean
  /** The lifter can set how far a deload goes (`deloadFactor`). */
  deloadPercent?: boolean
  /** A different number of sets alone is not a new plan (sessions.ts samePlan). */
  ignoresSets?: boolean
  /** A setting only this rule has, asked for in the exercise's settings: the most sets, or the shortest rest. */
  setting?: 'setsMax' | 'restMin'
  /** What the exercise's settings fill in once this rule applies; `chosen` when it was picked itself and not inherited. */
  opensWith?: (cfg: ExCfg, chosen: boolean) => ExCfg
  /** A line under the rule's settings, from the plan as typed. */
  preview?: (cfg: ExCfg) => Why
  /** Answers before any shared step, or null to go on with them. */
  before?: (lift: Lift) => Prescription | null
  /** The very first session; left out, the plan stands as it is. */
  first?: (lift: Lift) => Omit<Prescription, 'policy' | 'kind' | 'why'>
  /** The first session of an edited or borrowed plan; left out, the plan's reps at the held weight. */
  restart?: (lift: Lift & { last: PastSession }, from: Restart) => Omit<Prescription, 'policy' | 'kind' | 'why'>
  /** What the rule moves besides weight, reps and seconds, as the last session had it: what stays after a session with a set cut (next.ts sameAgain). */
  again?: (lift: TrainedLift) => Partial<Prescription>
  /** A session that fell short but still moved forward does not count as stuck. */
  progressed?: (sessions: readonly SessionRead[], i: number) => boolean
  /** The next session, from the last one. */
  next: (lift: TrainedLift) => Prescription
}
