// Main lift or accessory (#165). A squat earns a longer rest than a curl, and "Auto for compounds"
// ramps the one and not the other. The catalogue's "mechanics" decides where an exercise has it
// (#251); elsewhere the name does, and a name gets some wrong (a machine press, your own
// exercises), so each exercise can be told which it is:
// S.liftKind[id] = { kind: 'main' | 'accessory' | null, _ts }, a stamped map like S.loadKind.
import { exerciseOf } from './exercises.ts'
import type { ExCfg, State } from './model.ts'

type Maybe<T> = T | null | undefined
type Ref = Maybe<string | { id?: unknown }>
export type LiftKind = 'main' | 'accessory'

const isMap = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const idOf = (ref: Ref): string | null => {
  const id = typeof ref === 'string' ? ref : ref?.id
  return typeof id === 'string' ? id : null
}

// Lifts that move several joints under load, for an exercise without "mechanics": read off the
// name ("pull up", "pull-up" and "pullup" are all in the catalogue); the isolation words win, so a "leg
// extension" or a "calf press" is not a squat. "Lateral" and "twist" are not among them: a raise is
// caught by its own word, and a lateral pulldown, a lateral lunge and a unilateral row are compounds.
const COMPOUND =
  /squat|deadlift|\bpress\b|\brow\b|rowing|pull[- ]?ups?\b|chin[- ]?ups?\b|muscle[- ]?up|\bdips?\b|lunge|clean|snatch|jerk|thrust|good[- ]?morning|step[- ]?ups?\b|push[- ]?ups?\b|hack|rack pull|pull[- ]?down|swing|carry|landmine/i
const ISOLATION =
  /curl|extension|raise|\bfly\b|flye|kickback|shrug|calf|crunch|pull-?over|push[- ]?down|face pull|wrist|adduct|abduct|stretch|\bsit[- ]?up|scapula/i
const SOFT_CATS = new Set(['stretching', 'mobility', 'yoga', 'pilates', 'cardio', 'rehab'])

/** Whether an exercise reads as a compound lift, whatever you said about it: isMainLift asks that too. */
export function isCompoundEx(idOrCfg: Maybe<string | ExCfg>): boolean {
  const ex = exerciseOf(typeof idOrCfg === 'string' ? idOrCfg : idOrCfg?.id)
  if (!ex) return false
  if (SOFT_CATS.has(ex.cat ?? '') || ex.bp === 'cardio') return false
  if (ex.mc) return ex.mc === 'compound'
  const n = ex.n || ''
  return COMPOUND.test(n) && !ISOLATION.test(n)
}

/** Stretches, mobility, rehab and cardio: work that is not about how hard a set is. */
export const isSoftEx = (id: string): boolean => {
  const ex = exerciseOf(id)
  return !!ex && (SOFT_CATS.has(ex.cat ?? '') || ex.bp === 'cardio')
}

/** What you said the exercise is, or null when its name decides. */
export function liftKindOf(S: Maybe<Partial<State>>, ref: Ref): LiftKind | null {
  const id = idOf(ref)
  const own = id !== null && isMap(S?.liftKind) ? S.liftKind[id] : null
  const kind = isMap(own) ? own.kind : null
  return kind === 'main' || kind === 'accessory' ? kind : null
}

/** Whether an exercise is trained as a main lift: your own say, else the catalogue's or its name's. */
export function isMainLift(S: Maybe<Partial<State>>, ref: Ref): boolean {
  const own = liftKindOf(S, ref)
  return own ? own === 'main' : isCompoundEx(idOf(ref))
}

/**
 * S.liftKind with the exercise's kind set, or back on its name's (null). The way back is a stamped
 * null rather than a deleted key, so it wins a sync against the other device's choice.
 */
export const withLiftKind = (
  map: unknown,
  exId: string,
  kind: LiftKind | null,
  now: number = Date.now()
): NonNullable<State['liftKind']> => ({
  ...(isMap(map) ? (map as State['liftKind']) : {}),
  [exId]: { kind, _ts: now }
})
