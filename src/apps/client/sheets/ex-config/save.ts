import type { ExCfg, Intensifier } from '@forklift/core/model'
import { withBackups } from '../../lib/routine-backups.ts'
import { normalizeTempo } from '../../lib/tempo.ts'
import { EXIDX, isBodyweightEq } from '@forklift/core/exercises'
import { MAX_PLANNED_WARMUPS } from '@forklift/core/history'
import { setBandsOf } from '@forklift/core/bands'
import { isBellEx, dbLoadOf } from '@forklift/core/dumbbells'
import { DENSITY_FLOOR } from '@forklift/core/progression'
import { normalizeRepRange } from '@forklift/core/rep-range'
import { isBackoff } from '@forklift/core/backoff'
import { backoffSetsOf, rpeTargetOf } from '@forklift/core/effort-target'
import { normalizePyramid, normalizePyramidRest, normalizePyramidWeight, flatFromPyramid } from '@forklift/core/pyramid'
import { clampIncline, clampLevel } from '@forklift/core/incline'
import { warmupModeOf, ownRowsOf } from '@forklift/core/warmup-ramp'
import { backoffOffered, weightlessOf, setsMaxOf, aimOffered } from '../ProgressionFields.tsx'
import type { Draft } from './draft.ts'
import { PLAN_MAX_SETS } from './limits.ts'

// What Save writes. A field is written only when it was picked or differs from its default, so a
// plan file stays readable and a config that never touched a setting keeps the exact shape it had.

/** What saving reads of the sheet. */
export type SaveDraft = Pick<
  Draft,
  'ex' | 'c' | 'mode' | 'cardio' | 'bw' | 'perSide' | 'pyramid' | 'ranged' | 'rule' | 'bandsOn'
>

// The drop-set and rest-pause fields take what is typed and are held to their minimums once left
// (Stepper `min`). A sheet saved from a field still being typed in is held to them here: an
// emptied weight drop would otherwise plan drops at the same weight.
const intensifierToSave = (x: Intensifier): Intensifier =>
  x.type === 'dropset'
    ? (({ on, ...rest }) => ({
        ...rest,
        count: Math.max(1, Math.round(x.count!) || 0),
        pct: Math.max(5, Number(x.pct) || 0),
        ...(on === 'last' ? { on: 'last' } : {})
      }))(x)
    : x.type === 'restpause'
      ? { ...x, totalReps: Math.max(1, Math.round(x.totalReps!) || 0), restSec: Math.max(5, Number(x.restSec) || 0) }
      : x.type === 'cluster'
        ? { ...x, size: Math.max(1, Math.round(x.size!) || 0), restSec: Math.max(5, Number(x.restSec) || 0) }
        : x

// Only carry progression settings that differ from the inherited default, so a plan file
// stays readable and "follow the routine" keeps meaning exactly that.
function progressionOf({ c, rule, bw }: SaveDraft): ExCfg {
  const prog: ExCfg = {}
  if (c.prog) prog.prog = c.prog
  if (c.inc! > 0) prog.inc = c.inc
  // Epley deloading is configurable per occurrence, but the default stays omitted so older
  // plans retain their compact shape and keep the existing 90% behaviour.
  if (rule?.deloadPercent && !bw) {
    const deloadFactor = Math.max(0.5, Math.min(0.95, Number(c.deloadFactor) || 0.9))
    if (deloadFactor !== 0.9) prog.deloadFactor = deloadFactor
  }
  // Shorter rests: the floor, only when it is not the default.
  if (rule?.setting === 'restMin') {
    const restMin = Math.max(15, Math.min(600, Math.round(Number(c.restMin)) || DENSITY_FLOOR))
    if (restMin !== DENSITY_FLOOR) prog.restMin = restMin
  }
  return prog
}

// Written only when it differs from what the dataset already says, so a barbell config
// stays exactly the shape it was before these flags existed.
// `bodyweight` is true of a hold as much as of a set of reps. `side` used to be dropped on
// switching to Time too — a timed hold has no rep count to split — but "per side" does not
// have to mean splitting: for a hold it means doing the whole thing once per side, so the
// flag now survives the switch and buildWorkSets doubles the planned sets instead.
const flagsOf = ({ ex, bw }: SaveDraft): ExCfg => (bw !== isBodyweightEq(ex.id) ? { bodyweight: bw } : {})

// Free text, e.g. a pyramid's per-set loading ("bar only, +1 plate/side each set") — the
// sets/reps/weight fields are one flat target and have no room for that on their own.
function noteOf({ c }: SaveDraft): ExCfg {
  const note = (c.note || '').trim().slice(0, 500)
  return note ? { note } : {}
}

// Only written when there are any, so a plan that never asked for warm-ups keeps the exact
// shape it had — and reads back as 0 either way (buildSets).
// The slot's own warm-up choice (core/warmup-ramp.ts): Auto, a block of its own or none, written
// only when picked; otherwise the older count, or nothing and the slot follows Settings.
function warmupsOf({ c }: SaveDraft): ExCfg {
  const warmChoice = warmupModeOf(c)
  if (warmChoice) {
    const ownRows = warmChoice === 'own' ? ownRowsOf(c) : []
    return { warmup: warmChoice, ...(ownRows.length ? { warmupRows: ownRows } : {}) }
  }
  const warmupSets = Math.max(0, Math.min(MAX_PLANNED_WARMUPS, Math.round(c.warmupSets!) || 0))
  return warmupSets ? { warmupSets } : {}
}

// Per-exercise rest (issue #10): written only when a positive value was set, so 0 keeps
// inheriting the global rest timer and a config that never touched it stays the shape it
// was. Mode-independent — a heavy triple, a plank and a cardio interval all rest.
// "No timer" is its own `restOff` rather than a 0, which has always meant the default.
function restOf({ c }: SaveDraft): ExCfg {
  const restSec = Math.max(0, Math.round(c.restSec!) || 0)
  return restSec ? { restSec } : c.restOff === true ? { restOff: true } : {}
}

// What a dumbbell weight means in this slot (core/dumbbells.ts): written only when the slot
// picked its own, so every other config stays the shape it was.
function dumbbellMeaningOf({ ex, c, bw }: SaveDraft): ExCfg {
  const dbLoad = isBellEx(ex) && !bw ? dbLoadOf(c.dbLoad) : null
  return dbLoad ? { dbLoad } : {}
}

// "Last set to failure": written only when on, so a plan that never asked keeps its shape.
const failureOf = ({ c }: SaveDraft): ExCfg => (c.lastToFailure === true ? { lastToFailure: true } : {})

// Planned substitutes (lib/routine-backups.ts): kept whenever the slot has them, whichever
// sheet saves it, so an edit here never drops them; only real exercises, never itself.
const backupsOf = ({ ex, c }: SaveDraft) => withBackups(c.subs, ex.id, id => !!EXIDX[id], c.subCfg)

// The rest into the next exercise (D#487), only when picked: else the profile's or the work rest.
const nextRestOf = ({ c }: SaveDraft): ExCfg =>
  c.nextRestOff === true ? { nextRestOff: true } : c.nextRestSec! > 0 ? { nextRestSec: Math.round(c.nextRestSec!) } : {}

// The warm-ups' own rest and the break between sides (Discord "set-specific rest timers"):
// optional fields, written only when chosen, so a config that never touched them keeps its
// exact shape and rests as it always did (core/supersetFlow.ts warmupRestSecFor, sideRestFor).
const warmupRestOf = ({ c }: SaveDraft): ExCfg =>
  c.warmupRestOff === true
    ? { warmupRestOff: true }
    : c.warmupRestSec! > 0
      ? { warmupRestSec: Math.round(c.warmupRestSec!) }
      : {}
const sideRestOf = ({ c, perSide, mode }: SaveDraft): ExCfg =>
  perSide && mode === 'time' && c.sideRestOff === true
    ? { sideRestOff: true }
    : perSide && c.sideRestSec! > 0
      ? { sideRestSec: Math.round(c.sideRestSec!) }
      : {}
const setRestsOf = (d: SaveDraft): ExCfg => ({
  ...warmupRestOf(d),
  ...nextRestOf(d),
  ...sideRestOf(d),
  // Holds that start by themselves, this exercise's own say (lib/auto-holds.ts autoHoldsFor):
  // written only when picked, so every other hold follows Settings. The countdown before them likewise.
  ...(d.mode === 'time' && typeof d.c.autoHold === 'boolean' ? { autoHold: d.c.autoHold } : {}),
  ...(d.mode === 'time' && typeof d.c.countInSec === 'number' ? { countInSec: d.c.countInSec } : {})
})

const setsOf = ({ c, cardio }: SaveDraft) =>
  Math.min(PLAN_MAX_SETS, Math.max(1, Math.round(c.sets!) || (cardio ? 1 : 3)))
const loadOf = (c: ExCfg) => Math.max(0, c.weight || 0)

function cardioConfig(d: SaveDraft): ExCfg {
  const { c } = d
  // The treadmill's grade, only when it has one, so a flat slot keeps the shape it had.
  const incline = clampIncline(c.incline)
  const level = clampLevel(c.level)
  return {
    sets: setsOf(d),
    min: Math.max(1, Math.round(c.min!) || 20),
    speed: Math.max(0, c.speed || 8),
    ...(incline! > 0 ? { incline } : {}),
    ...(level! > 0 ? { level: level! } : {}),
    ...noteOf(d),
    ...restOf(d),
    ...nextRestOf(d),
    ...backupsOf(d)
  }
}

const distanceConfig = (d: SaveDraft): ExCfg => ({
  sets: setsOf(d),
  mode: 'distance',
  m: Math.max(1, Math.round(d.c.m!) || 20),
  weight: loadOf(d.c),
  ...flagsOf(d),
  ...noteOf(d),
  ...warmupsOf(d),
  ...restOf(d),
  ...setRestsOf(d),
  ...dumbbellMeaningOf(d),
  ...failureOf(d),
  ...backupsOf(d)
})

const timeConfig = (d: SaveDraft): ExCfg => ({
  sets: setsOf(d),
  mode: 'time',
  sec: Math.max(1, Math.round(d.c.sec!) || 45),
  weight: loadOf(d.c),
  ...flagsOf(d),
  ...(d.perSide ? { side: true } : {}),
  ...progressionOf(d),
  ...noteOf(d),
  ...warmupsOf(d),
  ...restOf(d),
  ...setRestsOf(d),
  ...dumbbellMeaningOf(d),
  ...failureOf(d),
  ...backupsOf(d)
})

/** The reps to store, with the bottom of the range when the rule climbs one. */
function repTarget({ c, perSide, ranged }: SaveDraft): { reps: number; repsMin?: number } {
  // A unilateral target is stored even: the split has to divide, and a typed 15 would
  // otherwise plan seven reps on one side and eight on the other, every session.
  const typed = Math.max(1, Math.round(c.reps!) || 10)
  const stride = perSide ? 2 : 1
  const reps = perSide ? Math.ceil(typed / stride) * stride : typed
  return ranged ? normalizeRepRange(reps, c.repsMin, stride) : { reps }
}

// The list is the prescription; sets and reps follow it, so everything that reads the
// flat target (a config sheet reopened with the toggle off, older builds) still makes sense.
function pyramidOf({ c, pyramid, perSide, bw }: SaveDraft): ExCfg | null {
  const list = pyramid ? normalizePyramid(c.pyramid, perSide ? 2 : 1) : []
  if (!list.length) return null
  const rest = normalizePyramidRest(c.pyramidRest, list.length)
  const weight = bw ? [] : normalizePyramidWeight(c.pyramidWeight, list.length)
  return {
    ...flatFromPyramid(list),
    pyramid: list,
    ...(rest.length ? { pyramidRest: rest } : {}),
    ...(weight.length ? { pyramidWeight: weight } : {})
  }
}

// Back-off sets and the target effort: written only when on, and only where the sheet offered them.
function addEffort(out: ExCfg, { ex, c, bw }: SaveDraft) {
  const offered = backoffOffered(out, 'reps', ex, bw)
  if (c.backoff === true && offered && isBackoff({ ...out, backoff: true })) out.backoff = true
  const after = offered ? backoffSetsOf({ ...out, id: ex.id, backoffSets: c.backoffSets }) : null
  if (after) out.backoffSets = after
  const aim = aimOffered(out, 'reps', ex, weightlessOf(out, 'reps', bw))
    ? rpeTargetOf({ ...out, id: ex.id, rpeTarget: c.rpeTarget })
    : null
  if (aim != null) out.rpeTarget = aim
}

function repsConfig(d: SaveDraft): ExCfg {
  const { c, bw } = d
  const { reps, repsMin } = repTarget(d)
  // The bands each set starts with (core/bands.ts), only on a band exercise and only when picked.
  const planBands = d.bandsOn ? setBandsOf({ bands: c.bands }) : []
  const sets = setsOf(d)
  const out: ExCfg = {
    sets,
    mode: 'reps',
    reps,
    weight: loadOf(c),
    ...flagsOf(d),
    ...(d.perSide ? { side: true } : {}),
    ...progressionOf(d),
    ...noteOf(d),
    ...warmupsOf(d),
    ...restOf(d),
    ...setRestsOf(d),
    ...dumbbellMeaningOf(d),
    ...backupsOf(d),
    ...(planBands.length ? { bands: planBands } : {})
  }
  const tempo = normalizeTempo(c.tempo)
  if (tempo) out.tempo = tempo
  const pyramid = pyramidOf(d)
  if (pyramid) Object.assign(out, pyramid)
  if (repsMin !== undefined) out.repsMin = repsMin
  // Triple progression's set ceiling, written only when it is above the starting sets: at the
  // same number it would add nothing, and the plan keeps the shape it had.
  if (d.rule?.setting === 'setsMax' && !pyramid && setsMaxOf(c) > sets) out.setsMax = setsMaxOf(c)
  // A ceiling below the working reps would tell you to add a set on day one.
  if (bw && !(out.weight! > 0) && c.repsMax! > 0) out.repsMax = Math.max(reps, Math.round(c.repsMax!))
  // Every set in this exercise becomes a drop-set/rest-pause (buildSets stamps the rows) —
  // decided here, in the plan, not re-decided live each time you train it.
  if (!pyramid && c.intensifier?.type) out.intensifier = intensifierToSave(c.intensifier)
  addEffort(out, d)
  // A pyramid has its own Max set for this, so the flag is not offered (or kept) there.
  if (!pyramid) Object.assign(out, failureOf(d))
  return out
}

/** The settings on the sheet as the slot keeps them. */
export function configToSave(d: SaveDraft): ExCfg {
  if (d.cardio) return cardioConfig(d)
  if (d.mode === 'distance') return distanceConfig(d)
  if (d.mode === 'time') return timeConfig(d)
  return repsConfig(d)
}
