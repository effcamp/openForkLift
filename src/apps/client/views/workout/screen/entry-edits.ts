// Every change to one exercise of the open workout from the screen around it: a typed number, a set or a
// warm-up more, a pair. (What a set's own menu changes is in ../edits.ts.)
import { noteCut } from '@forklift/core/cut-sets'
import { inclineFrom, levelFrom } from '@forklift/core/incline'
import { settleSpeed } from '@forklift/core/distance'
import { ownedWeightsFor } from '@forklift/core/dumbbells'
import { exView, inEntryUnit, shownWeight } from '@forklift/core/ex-unit'
import {
  barFloor,
  cascadeWeight,
  EFFORT,
  effortOf,
  insertWarmupRow,
  isPerSide,
  modeOf,
  pairAdjacent,
  removeLastSet,
  unpairSuperset
} from '@forklift/core/history'
import type { SetRow } from '@forklift/core/model'
import { defaultIncrement } from '@forklift/core/progression'
import {
  isSideSet,
  isWarmupRow,
  makeSideSet,
  markWarmupEdited,
  WEIGHT_ORIGIN_MANUAL
} from '@forklift/core/workout-model'
import { followSet } from '../../../lib/live-effort.ts'
import { rerampOpen } from '../reramp.ts'
import type { Live, LiveEntry } from '../types.ts'
import { isEditing, liveState, update } from './live.ts'

// An exercise with a unit of its own (#657) is changed in that unit, as it is shown and typed:
// a weight from its row, a cascade, an added set or warm-up, the watch's numbers.
export const mutEntry = (idx: number, fn: (e: LiveEntry) => void) =>
  update((s: Live) => {
    inEntryUnit(s, idx, fn)
  }, true)
// Clearing an optional field drops the key rather than storing null, so a set only carries
// what was actually logged — in the session, in history and in a backup.
export const setField = (idx: number, i: number, field: string, v: unknown) =>
  mutEntry(idx, (e: LiveEntry) => {
    const prev = e.sets[i]?.w
    if (v == null) delete e.sets[i]![field]
    else e.sets[i]![field] = v
    // Typing a duration IS the new plan, the same way ticking the row ends it: a plan a displaced
    // hold put aside must not outrank what you just typed, or the field would read 45 and the ▶
    // would still hold the 30 the row was asking for before.
    if (field === 'sec') delete e.sets[i]!.planSec
    // A cardio row with a distance (#887): its speed follows the distance and the minutes.
    if (field === 'km' || (field === 'min' && Number(e.sets[i]!.km) > 0)) settleSpeed(e.sets[i]!)
    // Changing a work set's weight cascades to the following inherited work sets, so a correction
    // carries through without retyping every row while explicit manual exceptions stay put. A
    // warm-up edit stays on its own row, and the later rungs keep their ramp loads.
    if (field === 'w') {
      const { rpeFrom: _eased, ...own } = e.sets[i]!
      e.sets[i] = { ...own, weightOrigin: WEIGHT_ORIGIN_MANUAL }
      // Only the later sets that still held this set's old weight follow (#1166): a pyramid's
      // or last time's per-set loads stay their own.
      e.sets = cascadeWeight(e.sets, i, v as number | null, undefined, e.target?.backoffStep, { prev })
      rerampOpen(liveState(), e, i)
    }
    // Back-off sets follow the top set, and a set over the RPE target makes the rest lighter.
    followSet(liveState(), e, i, field)
    // A warm-up you changed is yours from now on ("Your last session" carries it, #525).
    e.sets[i] = markWarmupEdited(e.sets[i]!, field)
  })

const newSet: Record<string, (e: LiveEntry, l: SetRow | undefined) => SetRow[]> = {
  cardio: (e, l) => [
    {
      min: l ? l.min : e.target!.min || 20,
      speed: l ? l.speed : e.target!.speed || 8,
      ...(Number(l?.km) > 0 ? { km: l!.km } : {}),
      ...inclineFrom(l || e.target),
      ...levelFrom(l || e.target),
      done: false
    }
  ],
  time: (e, l) => {
    const sec = l ? l.sec : e.target!.sec || 45
    const w = l ? l.w || 0 : e.target!.weight || 0
    // A timed per-side exercise is planned in pairs (buildWorkSets), so one more "set" is one
    // more hold on each side, not a lone row an L/R count would fall out of sync with.
    if (!isPerSide({ ...e.target, id: e.id })) return [{ sec, w, done: false }]
    return [
      { sec, w, done: false, side: 'L' },
      { sec, w, done: false, side: 'R' }
    ]
  },
  reps: (e, l) => {
    // An extra set past a pyramid copies the last one's target, Max included.
    const row = { w: l ? l.w : 0, r: l ? l.r : e.target!.reps, done: false, ...(l?.max ? { max: true } : {}) }
    // One more after the back-off sets is one more of those.
    const backoff = l?.backoff ? { backoff: true } : {}
    if (!isPerSide({ ...e.target, id: e.id })) return [{ ...row, ...backoff }]
    // A unilateral exercise keeps adding per-side rows (issue #60): seed each side from the
    // previous set's own side when it had one, else split the row's total evenly.
    const sides = l && isSideSet(l) ? { w: l.sides.L.w, r: (l.sides.L.r || 0) * 2 } : row
    return [{ ...makeSideSet(sides), ...backoff }]
  }
}

export const addSet = (idx: number) =>
  mutEntry(idx, (e: LiveEntry) => {
    const make = newSet[modeOf({ ...e.target, id: e.id })] ?? newSet.reps!
    e.sets.push(...make(e, e.sets[e.sets.length - 1]))
  })

export const removeSet = (idx: number) =>
  mutEntry(idx, (e: LiveEntry) => {
    const was = e.sets
    e.sets = removeLastSet(was)
    // A planned set taken off is one cut, not one missed. (A saved workout being edited keeps its own count.)
    if (!isEditing()) noteCut(e, was.slice(e.sets.length))
  })

export const addWarmup = (idx: number) =>
  mutEntry(idx, (e: LiveEntry) => {
    const m = modeOf({ ...e.target, id: e.id })
    const V = exView(liveState(), e.id)
    // A warm-up of a dumbbell lift lands on a bell you own when the profile lists them (#376).
    const ramp = (m === 'reps' && ownedWeightsFor(V, { ...e.target, id: e.id })) || defaultIncrement(e.id, V.unit)
    const at = e.sets.findIndex((x: SetRow) => !isWarmupRow(x))
    e.sets = insertWarmupRow(e.sets, m, { ...e.target, id: e.id }, ramp, barFloor(V, e.id))
    // A warm-up added by hand is part of your setup, so the block keeps its length next time.
    const added = at === -1 ? e.sets.length - 1 : at
    e.sets[added] = markWarmupEdited(e.sets[added]!)
  })

export const pairAt = (first: number, second: number) =>
  update((s: Live) => {
    s.active.entries = pairAdjacent(s.active.entries, first, second)
  })

export const unpairAt = (idx: number) =>
  update((s: Live) => {
    s.active.entries = unpairSuperset(s.active.entries, idx)
  })

/** − and + from a live widget on a plain set: the screen's own setter (cascade, warm-up ramp), in the
 *  exercise's unit; a per-side set is left to lib/live-activity.ts applyAdjust. */
export function adjustRow(idx: number, i: number, field: string, v: number): boolean {
  const st = liveState()
  const e = st.active?.entries?.[idx]
  const row = e?.sets?.[i]
  if (!row || row.done || row.sides) return false
  if (field === 'w') setField(idx, i, 'w', shownWeight(st, e.id, v))
  else if (field === 'r') setField(idx, i, 'r', Math.max(0, Math.round(v)))
  else if (field === 'e') return adjustEffort(st, idx, i, v)
  else return false
  return true
}

function adjustEffort(st: Live, idx: number, i: number, v: number): boolean {
  const sc = (EFFORT as Record<string, { f: string } | undefined>)[effortOf(st)]
  if (!sc) return false
  mutEntry(idx, (en: LiveEntry) => {
    const x = en.sets[i]
    if (!x) return
    delete x.rir
    delete x.rpe
    if (v >= 0) x[sc.f] = v
    followSet(st, en, i, sc.f)
  })
  return true
}
