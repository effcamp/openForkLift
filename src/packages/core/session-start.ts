// How a session's exercise entries are built from a routine. Shared by the live start and by
// "log a past workout", which is the same screen pointed at another day — both must walk up
// to identical entries, or the two paths drift apart the first time a prescription rule changes.
// Imports both history.ts and progression.ts (which itself imports history.ts); nothing in
// either imports this file, so there is no cycle.
import {
  buildSets,
  applyIntensifierPlan,
  applyFailurePlan,
  modeOf,
  barFloor,
  isBw,
  isPerSide,
  lastEntryFor,
  lastWarmupsFor,
  insertWarmupRow,
  bandClimbReps
} from './history.ts'
import { isWarmupRow, isSideSet, makeSideSet, syncSideAggregate } from './workout-model.ts'
import type { DropGrid } from './workout-model.ts'
import {
  nextPrescription,
  applyPrescription,
  defaultIncrement,
  weightIncrement,
  plannedOf,
  deloadTo,
  DELOAD_FACTOR,
  sessionsFor
} from './progression.ts'
import { dropGrid } from './plates.ts'
import { backoffStepOf, applyBackoff } from './backoff.ts'
import { backoffSetsOf, withBackoffSets } from './effort-target.ts'
import { dbLoadFor, historyAs, ownedFloor, ownedWeightsFor, rowsOnOwned, withMeaning } from './dumbbells.ts'
import { isAssisted } from './exercises.ts'
import { sessionHistory } from './backfill.ts'
import { programmeSlot, pctWeight, programmeStatus } from './programmes.ts'
import { isDeloadDay, deloadSets } from './deload-cycle.ts'
import { todayISO } from './format.ts'
import { exConverted, exView, viewTarget, storedTarget, storedRow } from './ex-unit.ts'
import { warmupSource, warmupModeOf, withWarmupBlock } from './warmup-ramp.ts'
import { withSessionTarget } from './session-targets.ts'
import type { Prescription, PrescriptionKind, Why } from './progression.ts'
import type { ProgrammeSlot } from './programmes.ts'
import type { Entry, ExCfg, Routine, RoutineSlot, SetRow, State } from './model.ts'

type Maybe<T> = T | null | undefined
type Step = number | readonly number[]
/** A planned exercise's settings with the exercise it is for. */
type Cfg = ExCfg & { id: string }
type RoutineArg = Maybe<Pick<Routine, 'id'> & Partial<Routine>>

/**
 * The prescription an entry was built with: the policy's (nextPrescription), a deload week's, a
 * programme's (programmePlan), or none ('off'). Kept on the entry to explain its numbers.
 */
export interface SessionPlan extends Omit<Prescription, 'kind' | 'rowReps' | 'why'> {
  kind: PrescriptionKind | 'deloadweek' | 'programme'
  rowReps?: number[] | undefined
  why?: Why | undefined
  prog?: { deload?: boolean; week?: number; weeks?: number; pct?: number; rpe?: number }
  /** The weight was typed for this workout (buildPlannedEntry's `weight`), so no rule explains it. */
  typed?: true
}

/** What a planned build gives back: the entry's target, plan and rows, before it is placed. */
export interface BuiltEntry {
  target: ExCfg
  plan: SessionPlan | null
  sets: SetRow[]
  planned?: ExCfg
  carried?: true
  deload?: true
}
/** A planned build always has a plan (with kind 'off' when there is no prescription). */
export type PlannedEntry = BuiltEntry & { plan: SessionPlan }

/**
 * Where a planned session's reps come from (Settings → During a workout). 'plan', the default:
 * the routine's own sets × reps, with history and the progression policy deciding the weight —
 * and a policy that moves reps (double progression, bodyweight, a timed hold) still moving them
 * from there. 'last': the reps you logged last time, the way every planned session opened before
 * this setting existed. A profile saved before it, or one that never chose, reads as 'plan'.
 *
 * An exercise whose progression is off has no prescription, so its rows open at the routine's own
 * weight and reps. 'last' sends those to last time's weight and reps too (the weight as well as
 * the reps, since no policy is there to decide it). A deload or rehab routine (`noProg`) keeps the
 * routine's numbers.
 */
export const startsFromLast = (st: Maybe<Partial<State>>): boolean => st?.startFrom === 'last'

/**
 * One carried warm-up row: the load and reps (or duration) the last session logged, reset for
 * the new one. Nothing else survives — not done, not effort, not the tick time, not drops or
 * bursts. A per-side row keeps each side's own numbers and resyncs its aggregate. `edited`
 * stays, so a warm-up you set by hand is carried again next time.
 */
const carriedWarmupRow = (row: SetRow, mode: string): SetRow => {
  if (isSideSet(row)) {
    const side = (s: Maybe<SetRow>) => ({ w: Number(s?.w) || 0, r: Number(s?.r) || 0, done: false })
    return syncSideAggregate({
      phase: 'warmup',
      warmup: true,
      edited: true,
      sides: { L: side(row.sides.L), R: side(row.sides.R) }
    })
  }
  if (mode === 'time')
    return { sec: row.sec, w: Number(row.w) || 0, done: false, phase: 'warmup', warmup: true, edited: true }
  if (mode === 'distance')
    return { m: row.m, w: Number(row.w) || 0, done: false, phase: 'warmup', warmup: true, edited: true }
  return { w: Number(row.w) || 0, r: Number(row.r) || 0, done: false, phase: 'warmup', warmup: true, edited: true }
}

/**
 * Puts a carried warm-up block in front of the finished work rows. Only the rows you set by hand
 * (`edited`, workout-model.ts markWarmupEdited) keep last time's numbers; an automatic rung in
 * the block is built again with insertWarmupRow, so it still ramps toward today's work weight
 * instead of freezing at the one it was made for. The block's length is last time's.
 */
function withCarriedWarmups(
  rows: SetRow[],
  carry: SetRow[],
  mode: string,
  cfg: Cfg,
  step: Step,
  floor: number
): SetRow[] {
  let out = rows
  for (const row of carry) {
    if (!row.edited) {
      out = insertWarmupRow(out, mode, cfg, step, floor)
      continue
    }
    const at = out.findIndex(x => !isWarmupRow(x))
    out =
      at === -1
        ? [...out, carriedWarmupRow(row, mode)]
        : [...out.slice(0, at), carriedWarmupRow(row, mode), ...out.slice(at)]
  }
  return out
}

/**
 * The warm-up block "Your last session" carries into a planned build (#525), or null when
 * there is nothing to carry — no last entry, no warm-up rows in it, or rows that no longer fit
 * the exercise's mode (a rep count for an exercise that is timed now, or none for one that is
 * reps now). Null means the ramp is built from the routine's `warmupSets` exactly as before.
 * A block with no row set by hand is an automatic ramp, so that is null too: carrying it would
 * freeze the first session's 50/75% rungs while the work weight climbs, and the routine's own
 * warm-up count would stop mattering. Rows from before the `edited` mark read as automatic.
 */
function carriedWarmups(st: State, cfg: Cfg, routine: RoutineArg, noProg: boolean): SetRow[] | null {
  if (warmupSource(st, cfg).kind === 'last') return lastWarmups(st, cfg, routine?.id)
  if (!startsFromLast(st) || noProg || cfg.intensifier?.type === 'restpause') return null
  // A slot that chose its warm-ups (auto, its own saved rows, none) keeps that choice: today's
  // tweaks are today's, and the saved block is not overwritten by them (#525).
  if (warmupModeOf(cfg)) return null
  const mode = modeOf(cfg)
  // Cardio has no carried warm-up block. A rep exercise with progression off still carries
  // marked warm-ups when it starts its work rows from the last session.
  if (mode === 'cardio') return null
  const rows = lastEntryFor(st, cfg.id, routine?.id)?.warmups || []
  if (!rows.some(row => row.edited)) return null
  return rows.every(row => fitsMode(row, mode)) ? rows : null
}

const fitsMode = (row: SetRow, mode: string): boolean =>
  mode === 'time' ? (row.sec ?? 0) > 0 : mode === 'distance' ? (row.m ?? 0) > 0 : isSideSet(row) || (row.r ?? 0) > 0

/**
 * The block "Like last time" opens with (#164): every warm-up you logged last time at the weight and
 * reps you did, whoever set it up, so none follows the work weight. Null the first time: the
 * warm-ups you add in that session are the ones the next opens with.
 */
export function lastWarmups(st: State, cfg: Cfg, rid: string | null | undefined): SetRow[] | null {
  const mode = modeOf(cfg)
  const rows = lastWarmupsFor(st, cfg.id, rid).filter(row => fitsMode(row, mode))
  return rows.length ? rows.map(row => ({ ...row, edited: true })) : null
}

/**
 * One planned exercise, built the way a session builds it: the prescription, the rows it opens
 * with and the target it is judged against. The session start, a mid-session edit of the
 * exercise, and an exercise added to or swapped into a planned session all build through here,
 * so an entry cannot come out differently depending on where it was made. `routine` is the one
 * the exercise is planned in: its own history comes first (#216) and its policy applies.
 * `noProg` builds the routine's own numbers with no prescription, as an excluded routine does.
 * `weight` is one typed for this workout: it goes before what the prescription or last time says, and
 * is taken as it is, also when the gym's own weights don't hold it.
 */
export function buildPlannedEntry(
  stored: State,
  cfg: Cfg,
  routine: RoutineArg,
  opts?: { noProg?: boolean; weight?: number | undefined }
): PlannedEntry {
  const weight = opts?.weight == null ? undefined : viewTarget(stored, cfg.id, { weight: opts.weight }).weight
  return inExUnit(stored, cfg, (st, c) => planEntry(st, c, routine, { ...opts, weight }))
}

// The work rows with the plan's shape on them: drop-sets, rest-pause or clusters on the top sets,
// the back-off sets after them (effort-target.ts), and "Last set to failure" on whichever is last.
function withShape(rows: SetRow[], cfg: Cfg, grid: DropGrid, floor: number): SetRow[] {
  if (!backoffSetsOf(cfg)) return applyIntensifierPlan(rows, cfg, grid)
  const tops = applyIntensifierPlan(rows, { ...cfg, lastToFailure: false }, grid)
  return applyFailurePlan(
    withBackoffSets(tops, cfg, { grid, floor, ...(isPerSide(cfg) ? { toRow: makeSideSet } : {}) }),
    cfg
  )
}

// A deload week of your own (deload-cycle.ts), with no programme running: fewer work sets,
// the weight and reps where they were, and the session kept out of progression (the caller
// reads `deload`). Only a lifting exercise of a routine; a timed hold or cardio trains as usual.
function inDeloadWeek(stored: State, cfg: Cfg, routine: RoutineArg, iso: string): boolean {
  return (
    !!routine &&
    modeOf(cfg) === 'reps' &&
    !(Array.isArray(cfg.pyramid) && cfg.pyramid.length) &&
    isDeloadDay(stored, iso, !!programmeStatus(stored, iso)?.current)
  )
}

// The deload week's plan: the top sets only, at the weight last lifted.
function deloadWeekPlan(st: State, cfg: Cfg, routine: RoutineArg, plan: SessionPlan): SessionPlan {
  const lastW: number | undefined = sessionsFor(st, cfg.id, cfg, routine?.id)
    .filter(x => x.mode === 'reps')
    .at(-1)?.weight
  const n = deloadSets(cfg.sets)
  const weight =
    lastW != null && lastW > 0
      ? lastW
      : plan.weight != null && plan.kind !== 'up'
        ? plan.weight
        : cfg.weight != null && cfg.weight > 0
          ? cfg.weight
          : null
  return {
    policy: plan.policy,
    kind: 'deloadweek',
    sets: n,
    ...(weight != null ? { weight } : {}),
    ...(cfg.reps != null && cfg.reps > 0 ? { reps: cfg.reps } : {}),
    why: ['Deload week: {0} of {1} sets, same weight. Lighter on purpose.', n, Math.max(1, cfg.sets || 1)],
    prog: { deload: true }
  }
}

/** What planEntry decided before the rows are built. */
interface EntryPlan {
  st: State
  cfg: Cfg
  routine: RoutineArg
  noProg: boolean
  plan: SessionPlan
  step: number
  cycle: boolean
  slot: ProgrammeSlot | null
  planReps: boolean
  fromLast: boolean
  policyKind: SessionPlan['kind']
}

// The rows of the session: built from the plan, on the gym's own weights, with back-off sets, the
// exercise's set shape and its warm-ups. `plan` may change (bands that climb restart the reps).
function plannedRows(p: EntryPlan) {
  const { st, cfg, routine, noProg, cycle, planReps, fromLast, policyKind, step } = p
  const reps = modeOf(cfg) === 'reps'
  // What the rows are built from: the routine's own, with a deload week's fewer sets.
  const rowCfg = cycle ? { ...cfg, sets: p.plan.sets } : cfg
  // Warm-ups ramp over the dumbbells you own when the profile lists them (issue #376): a rung
  // lands on the heaviest bell under it, never on a weight in between that no rack holds.
  const ramp = (reps && ownedWeightsFor(st, cfg)) || step
  // Back-off sets step down from the top set by the exercise's own step (backoff.ts).
  const backoffStep = reps && backoffStepOf(cfg, st.unit) ? step : 0
  // Warm-ups carried from the last session ("Your last session") are final: they go in front
  // AFTER the prescription, back-off and intensifier steps, none of which may rewrite them.
  const warmCarry = carriedWarmups(st, cfg, routine, noProg)
  // A generated or saved warm-up block (warmup-ramp.ts) is built last too, from the weight the
  // first work set really opens at, on the active gym's plates and dumbbells.
  const block = !warmCarry && ['auto', 'own', 'last'].includes(warmupSource(st, cfg).kind)
  const buildOpts = { step: ramp, rid: routine?.id, useTarget: policyKind === 'off' && !fromLast, planReps }
  // Bands that go up start the reps again from the bottom (history.ts seedBands): the heavier band
  // is this session's progress, not one rep more on top of it.
  const climbReps = p.plan.reps != null ? bandClimbReps(st, rowCfg, buildOpts) : 0
  if (climbReps) p.plan = { ...p.plan, reps: climbReps, rowReps: undefined, why: undefined }
  // On the gym's own bells or stack: history or the confirmed weight may hold a load this rack lacks.
  const owned = reps && !p.plan.typed ? ownedWeightsFor(st, cfg) : null
  const floor = barFloor(st, cfg.id)
  const built = rowsOnOwned(
    applyPrescription(
      buildSets(st, warmCarry || block ? { ...rowCfg, warmupSets: 0 } : rowCfg, buildOpts),
      p.plan as Partial<Prescription>,
      ramp,
      floor,
      isAssisted(cfg)
    ),
    owned
  )
  const rows = backoffStep ? applyBackoff(built, backoffStep) : built
  // A deload week does the top sets only: fewer sets is the point of it.
  const shaped = withShape(rows, cycle ? { ...cfg, backoffSets: undefined } : cfg, dropGrid(st, cfg), floor)
  const sets = warmCarry
    ? withCarriedWarmups(shaped, warmCarry, modeOf(cfg), cfg, ramp, floor)
    : block
      ? withWarmupBlock(st, cfg, shaped, { grid: dropGrid(st, cfg), floor, unit: st.unit })
      : shaped
  return { rows, sets, owned, backoffStep }
}

// What the session's target says: the routine's slot with what the plan moved.
function sessionTarget(
  cfg: Cfg,
  plan: SessionPlan,
  { meaning, backoffStep, cycle }: { meaning: string; backoffStep: number; cycle: boolean }
): Cfg {
  // `preType` is the routine editor's memory of the slot before a routine type (lib/circuit.ts), not a target.
  const { preType: _preType, ...target } = cfg
  // Stamped on the session, so the meaning it was logged with stays with it (dumbbells.ts).
  if (meaning !== 'as') target.dbLoad = meaning as Cfg['dbLoad']
  if (plan.weight != null) target.weight = plan.weight
  if (plan.reps != null) target.reps = plan.reps
  if (plan.sec != null) target.sec = plan.sec
  if (plan.sets != null) target.sets = plan.sets
  // Triple progression's per-set aim (progression.ts readSession grades by it). Only a session
  // whose prescription set it carries one: a config that picked one up from a copied target
  // must not have a later session graded against an old day's aims.
  if (Array.isArray(plan.rowReps)) target.rowReps = plan.rowReps
  else delete target.rowReps
  // The step the back-off sets were built with, kept on the session so reading it back
  // (progression.ts readSession) holds each set to its own weight even after the plan changes.
  if (backoffStep) target.backoffStep = backoffStep
  else delete target.backoffStep
  if (cycle) delete target.backoffSets
  // Undulating's day (progression.ts DUP_DAYS): the next session reads it to pick the day after.
  if (Number.isInteger(plan.dup)) target.dup = plan.dup
  else delete target.dup
  // Shorter rests (density): the rest this session runs on, which the next one steps down from.
  // "No timer" on the exercise stays no timer.
  if (plan.rest != null && plan.rest > 0 && !target.restOff) target.restSec = plan.rest
  return target
}

// The prescription for one exercise: the progression rule's, a deload week's or a programme's,
// and where the rows take their numbers from.
function entryPlan(stored: State, st: State, cfg: Cfg, routine: RoutineArg, noProg: boolean): EntryPlan {
  // `plan` is kept on the entry purely so the workout can explain the number it chose.
  let plan: SessionPlan = noProg ? { policy: 'off', kind: 'off' } : nextPrescription(st, cfg, routine)
  // The warm-up ramp and the prescription snap to the exercise's own increment (1.25 kg
  // plates exist), not the unit default; a timed exercise's `inc` is seconds, so it keeps the
  // default for its optional load.
  const step = modeOf(cfg) === 'reps' ? weightIncrement(cfg, st.unit) : defaultIncrement(cfg.id, st.unit)
  // A running programme's target for this exercise this week (programmes.ts) replaces the
  // policy's prescription: the weight from the %1RM, the reps from the routine, so neither the
  // policy nor "Your last session" moves numbers the programme set.
  const iso = stored?.active?.d || todayISO()
  const slot = noProg ? null : programmeSlot(stored, routine?.id, cfg.id, iso)
  const cycle = !noProg && !slot && inDeloadWeek(stored, cfg, routine, iso)
  if (cycle) plan = deloadWeekPlan(st, cfg, routine, plan)
  const policyKind = plan.kind
  if (slot) plan = programmePlan(st, cfg, plan, slot, step)
  const planReps = !startsFromLast(st) || plan.kind === 'programme'
  const fromLast = !noProg && policyKind === 'off' && !slot && startsFromLast(st)
  return { st, cfg, routine, noProg, plan, step, cycle, slot, planReps, fromLast, policyKind }
}

function planEntry(
  stored: State,
  cfg: Cfg,
  routine: RoutineArg,
  { noProg = false, weight }: { noProg?: boolean; weight?: number | undefined } = {}
): PlannedEntry {
  // What a dumbbell weight means for this exercise today (dumbbells.ts): the history it
  // progresses from is read in that meaning, so a switch from "40 total" to per bell opens at
  // 20, not at 40 a hand. Only a switch between the two explicit meanings converts anything.
  const meaning = dbLoadFor(stored, cfg)
  const st = historyAs(stored, cfg.id, meaning)
  const p = entryPlan(stored, st, cfg, routine, noProg)
  if (weight != null) {
    const { why: _why, ...aims } = p.plan
    p.plan = { ...aims, kind: 'hold', weight, typed: true }
  }
  const { rows, sets, owned, backoffStep } = plannedRows(p)
  let plan = p.plan
  const { planReps, fromLast, slot, cycle } = p
  // The target says what the rows open at, so it sits on the same rack (rowsOnOwned above).
  if (owned && plan.weight != null && plan.weight > 0) plan = { ...plan, weight: ownedFloor(owned, plan.weight) }
  const target = sessionTarget(cfg, plan, { meaning, backoffStep, cycle })
  // Rows that opened at last session's reps rather than the plan's ("Your last session", and no
  // policy that decided reps), so the workout card can say where the number came from. Written
  // only when true, and never saved with the finished workout.
  // An exercise with progression off that opened at last time's numbers (fromLast) says so too.
  const carried =
    !planReps &&
    (plan.kind !== 'off' || fromLast) &&
    plan.reps == null &&
    modeOf(cfg) === 'reps' &&
    rows.some(s => !isWarmupRow(s) && s.r !== cfg.reps)
  // `planned` is what the routine asked for, kept apart from the target the prescription moved,
  // so the next session can tell an edited plan from a progressed one (nextPrescription).
  return {
    target,
    plan,
    sets,
    planned: plannedOf(cfg),
    ...(carried ? { carried: true } : {}),
    ...(slot?.deload || cycle ? { deload: true } : {})
  }
}

// An exercise with a weight unit of its own (#657, ex-unit.ts) is built in that unit: on the
// state as it sees it, so the progression's step, the warm-up ramp, the plates and a programme's
// %1RM land on that unit's grid. What comes out is stored back in the profile's unit, the
// numbers of the config it was built from kept as they were.
function inExUnit<B extends BuiltEntry>(stored: State, cfg: Cfg, build: (st: State, cfg: Cfg) => B): B {
  const id = cfg?.id
  if (!exConverted(stored, id)) return build(stored, cfg)
  const out = build(exView(stored, id), viewTarget(stored, id, cfg))
  return {
    ...out,
    target: storedTarget(stored, id, out.target, cfg),
    ...(out.planned ? { planned: storedTarget(stored, id, out.planned, plannedOf(cfg)) } : {}),
    sets: (out.sets || []).map(s => storedRow(stored, id, s))
  }
}

/**
 * The prescription a programme's target makes of the policy's (buildPlannedEntry). A %1RM with an
 * estimate to take it from sets the weight; without one (a first session, a body-weight lift) the
 * policy's weight stands. A deload week without a %1RM takes the policy's weight down by the
 * deload factor. The reps and sets are left to the routine, the RPE rides along to be shown.
 */
export function programmePlan(st: State, cfg: Cfg, plan: SessionPlan, slot: ProgrammeSlot, step: number): SessionPlan {
  const reps = modeOf(cfg) === 'reps' && !isBw(cfg) && !isAssisted(cfg)
  const owned = reps ? ownedWeightsFor(st, cfg) : null
  let weight =
    reps && slot.pct != null ? pctWeight(st, cfg.id, slot.pct, { step, owned, floor: barFloor(st, cfg.id) }) : null
  if (weight == null && slot.deload && reps) {
    const base = plan.weight ?? cfg.weight
    if (base != null && base > 0) weight = deloadTo(base, step, DELOAD_FACTOR)
  }
  const why = [
    slot.pct != null && weight != null
      ? 'Week {0} of {1}: {2}% of your best 1RM'
      : slot.deload
        ? 'Week {0} of {1}: deload week'
        : 'Week {0} of {1}',
    slot.week,
    slot.weeks,
    slot.pct
  ] as Why
  return {
    policy: plan.policy,
    kind: 'programme',
    why,
    // Without a weight of its own the policy's stands, so the weight still moves as it would have.
    ...(weight != null ? { weight } : plan.weight != null ? { weight: plan.weight } : {}),
    prog: {
      week: slot.week,
      weeks: slot.weeks,
      ...(slot.pct != null ? { pct: slot.pct } : {}),
      ...(slot.rpe != null ? { rpe: slot.rpe } : {}),
      ...(slot.deload ? { deload: true } : {})
    }
  }
}

/**
 * What an exercise's settings sheet opens with in a running session: the entry's target with the
 * sets and reps (the range, the seconds) its routine planned put back in place of today's.
 *
 * The sheet edits the plan. Today's target is the prescription, and a double-progression aim, a
 * bodyweight climb or a set the rep ceiling added has moved it off the plan. Opened at those
 * numbers, a save that changed nothing stamped them as the plan, and the next build read that as
 * an edit: "Plan changed", the raise undone within the session, the climb started again the next
 * time (#275). The weight stays today's, the one on the bar. An entry built before plans were
 * stamped has only its target.
 */
export function plannedConfigOf(entry: Maybe<Pick<Entry, 'target' | 'planned'>>): ExCfg {
  const out: ExCfg = { ...(entry?.target || {}) }
  const planned = entry?.planned
  if (!planned) return out
  for (const key of ['sets', 'reps', 'repsMin', 'sec']) {
    if (planned[key] != null) out[key] = planned[key]
    // A plan with no range has no bottom to keep.
    else if (key === 'repsMin') delete out.repsMin
  }
  return out
}

/**
 * Whether an entry is rebuilt the way an excluded routine builds its exercises: at the routine's
 * own numbers, with no prescription (buildPlannedEntry's `noProg`).
 *
 * `entry.noProg` comes from two places. A deload or rehab routine freezes it onto every exercise
 * it starts, and those are built without a prescription. An exercise's ⋯ menu sets it by hand for
 * one session, and that only stops the session from counting: its rows stay at the prescription.
 * Read as the first kind, a hand-set flag made a rebuild (Progression settings saved, a swap) drop
 * today's 102.5 to the routine's own 60, and its Undo then let those 60 count as progress. So only
 * an entry whose routine is itself kept out is built that way.
 */
export const builtOutOfProgression = (
  entry: Maybe<{ noProg?: boolean }>,
  routine: Maybe<{ excludeFromProgression?: boolean }>
): boolean => entry?.noProg === true && routine?.excludeFromProgression === true

/**
 * An exercise added to or swapped into a running session, beside `slot`. A planned slot builds
 * it the way its routine would; freestyle reproduces what you did last time, so swapping barbell
 * for dumbbell bench does not start you at an empty bar. Read from before the session's day when
 * it is logged into the past (sessionHistory).
 */
export function buildSessionEntry(
  st: State,
  id: string,
  cfg: ExCfg,
  routine: RoutineArg,
  slot?: Maybe<{ noProg?: boolean }>
): BuiltEntry {
  const full = { ...cfg, id }
  const past = sessionHistory(st)
  if (routine) return buildPlannedEntry(past, full, routine, { noProg: builtOutOfProgression(slot, routine) })
  return inExUnit(st, full, v => freestyleEntry(v, id, viewTarget(st, id, cfg)))
}

function freestyleEntry(st: State, id: string, cfg: ExCfg): BuiltEntry {
  const full = { ...cfg, id }
  const past = sessionHistory(st)
  // Freestyle stamps the meaning of a dumbbell weight and reads last time in it, the way
  // buildPlannedEntry does for a planned exercise (dumbbells.ts).
  const step =
    modeOf(full) === 'reps'
      ? ownedWeightsFor(st, full) || weightIncrement(full, st.unit)
      : defaultIncrement(id, st.unit)
  const source = warmupSource(st, full).kind
  const warmCarry = source === 'last' ? lastWarmups(historyAs(past, id, dbLoadFor(st, full)), full, null) : null
  const block = ['auto', 'own', 'last'].includes(source)
  const owned = modeOf(full) === 'reps' ? ownedWeightsFor(st, full) : null
  const rows = withShape(
    rowsOnOwned(
      buildSets(historyAs(past, id, dbLoadFor(st, full)), block ? { ...full, warmupSets: 0 } : full, {
        step,
        preferLast: true
      }),
      owned
    ),
    full,
    dropGrid(st, full),
    barFloor(st, id)
  )
  const sets = warmCarry
    ? withCarriedWarmups(rows, warmCarry, modeOf(full), full, step, barFloor(st, id))
    : block
      ? withWarmupBlock(st, full, rows, { grid: dropGrid(st, full), floor: barFloor(st, id), unit: st.unit })
      : rows
  return { target: withMeaning(st, cfg, id), plan: null, sets }
}

// Returns a bare array of session entries. "Excluded from progression" is per-entry now
// (`entry.noProg`, written only when true) rather than a wrapper flag — a rehab routine merged
// into real work must exclude only its own exercises. The merge helper (lib/session-merge.ts)
// stamps `entry.rid`, so the single-routine and combined paths share this builder unchanged; it
// only reads the routine's id, to start each exercise from that routine's own history (#216).
export function buildSessionEntries(st: State, r: Maybe<Routine>): (Entry & PlannedEntry)[] {
  // The prescription is applied as the session is built, so you walk up to the bar with the
  // right weight already on the screen instead of being told about it afterwards.
  const noProg = r?.excludeFromProgression === true
  const entries = (r ? r.ex : []).map((cfg, i, all): Entry & PlannedEntry => {
    const same = (x: RoutineSlot) => x.id === cfg.id
    const { deload, ...built } = buildPlannedEntry(st, cfg, r, { noProg })
    // A programme's deload week stays out of progression, as a deload routine does.
    return {
      id: cfg.id,
      sg: cfg.sg,
      place: { id: cfg.id, nth: all.slice(0, i).filter(same).length, of: all.filter(same).length },
      ...built,
      ...(noProg || deload ? { noProg: true } : {})
    }
  })
  // The rows a coach or planner set for this routine on this day (#972, session-targets.ts),
  // in place of the prescription's; the routine and its targets stay what they built.
  return withSessionTarget(st, r, entries, st?.active?.d || todayISO(), TARGET_HELPERS)
}
const TARGET_HELPERS = { modeOf, isPerSide }
