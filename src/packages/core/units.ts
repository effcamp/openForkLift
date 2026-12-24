// Converting a profile between kg and lb. Until now the unit switch only relabelled the numbers
// (60 kg became "60 lb", issue #22); this walks every stored weight once. Rounded to what a gym
// can load: lb to the nearest 0.5, kg to the nearest 0.25 — enough that a value converted there
// and back lands where it started for any plate-loadable number.
import { numberOf } from './any-value.ts'
import { isSideSet, syncSideAggregate } from './workout-model.ts'
import { workoutVolume } from './history.ts'
import { EXIDX } from './exercises.ts'
import { defaultBarWeight, barTypeWeight, type BarState } from './bar.ts'
import { dailyModeOf, daysFrom, readingRecords } from './weigh-ins.ts'
import type { Entry, ExCfg, SetRow, State, Workout } from './model.ts'

export const LB_PER_KG = 2.2046226218

/** A weight converter: the value (anything stored), and the value it replaces when known. */
export type Conv = (v: unknown, prev?: unknown) => unknown
type Obj = Record<string, unknown>
const objOf = (v: unknown): Obj | null => (v && typeof v === 'object' ? (v as Obj) : null)

/** A number left as it is when it is not one (null, '', junk), else converted. */
export function convertWeight<V>(value: V, from: unknown, to: unknown): V | number {
  if (from === to || value == null || value === '' || !Number.isFinite(numberOf(value))) return value
  const v = numberOf(value)
  if (to === 'lb') return Math.round(v * LB_PER_KG * 2) / 2
  return Math.round((v / LB_PER_KG) * 4) / 4
}

// An exercise with a weight unit of its own (#657, ex-unit.ts) is shown and typed in that unit
// while its weights are still stored in the profile's. Those convert exactly, not to a plate grid:
// 45 lb on a kg profile is stored as 20.4117 kg and reads back as 45 lb. Four places in storage,
// three on screen (EXACT_VIEW): a number typed in the other unit then comes back exactly as typed.
export const LB_KG = 0.45359237
export const EXACT_STORE = 4
export const EXACT_VIEW = 3
export function convertExact<V>(value: V, from: unknown, to: unknown, places: number = EXACT_STORE): V | number {
  if (from === to || value == null || value === '' || !Number.isFinite(numberOf(value))) return value
  const v = numberOf(value)
  const p = 10 ** places
  return Math.round((to === 'lb' ? v / LB_KG : v * LB_KG) * p) / p
}
// The usual load steps of each unit, pair by pair: a 2.5 kg step is a 5 lb one, not 5.51 lb. A step
// off this list converts exactly. Both columns are distinct, so the pairing works both ways.
// The fine ones too (a 0.1 kg microplate step is a 0.25 lb one): a plate grid turned 0.1 kg into 0 lb.
const STEP_PAIRS: [number, number][] = [
  [0.1, 0.25],
  [0.25, 0.5],
  [0.5, 1],
  [1, 2],
  [1.25, 2.5],
  [2.5, 5],
  [5, 10],
  [10, 20]
]
/** An increment in the other unit: its usual counterpart (STEP_PAIRS), else converted exactly. */
export function convertStep<V>(value: V, from: unknown, to: unknown, places: number = EXACT_STORE): V | number {
  if (from === to || !(numberOf(value) > 0)) return value
  const v = numberOf(value)
  const pair = STEP_PAIRS.find(p => Math.abs(p[from === 'kg' ? 0 : 1] - v) < 1e-6)
  return pair ? pair[to === 'kg' ? 0 : 1] : convertExact(v, from, to, places)
}
/** The unit an exercise is pinned to (S.exUnit[id] = { unit, _ts }), or null for the profile's. */
export function exUnitPin(S: Partial<State> | null | undefined, exId: string | null | undefined): 'kg' | 'lb' | null {
  const v = exId == null ? undefined : objOf(S?.exUnit)?.[exId]
  const u = objOf(v) ? (v as Obj).unit : v
  return u === 'kg' || u === 'lb' ? u : null
}

// Body weight is not loaded on a bar: the weigh-in sheet steps and stores it at 0.1, so plate
// rounding would move most weigh-ins on a kg → lb → kg round trip (78.6 → 173.5 → 78.75; QA C15).
// A tenth in either unit is fine enough that kg → lb → kg comes home for every 0.1-kg value.
export function convertBodyWeight<V>(value: V, from: unknown, to: unknown): V | number {
  if (from === to || value == null || value === '' || !Number.isFinite(numberOf(value))) return value
  const v = numberOf(value)
  return Math.round((to === 'lb' ? v * LB_PER_KG : v / LB_PER_KG) * 10) / 10
}

// Every weight in a set, a target or an entry, walked through `c`. The kg ↔ lb switch below
// passes the plate-grid rounding; a per-exercise unit (ex-unit.ts) passes an exact one, and
// hands `c` the same field of `prev` (the copy the value was made from) so a number that was not
// touched can be kept as it was stored. `cInc` is the converter for an increment, which a
// per-exercise unit snaps to the other unit's usual step rather than converting to the gram.
export const mapSetWeights = <T extends SetRow | null | undefined>(set: T, c: Conv, prev?: unknown): T => {
  if (!set || typeof set !== 'object') return set
  const p = prev && typeof prev === 'object' ? (prev as SetRow) : null
  const out: Obj = { ...set }
  if (isSideSet(set))
    return syncSideAggregate({
      ...set,
      sides: {
        L: mapSetWeights(set.sides.L, c, p?.sides?.L),
        R: mapSetWeights(set.sides.R, c, p?.sides?.R)
      }
    }) as T
  if (out.w != null) out.w = c(out.w, p?.w)
  if (out.rpeFrom != null) out.rpeFrom = c(out.rpeFrom, p?.rpeFrom)
  if (Array.isArray(out.drops)) out.drops = (out.drops as Obj[]).map((d, i) => ({ ...d, w: c(d.w, p?.drops?.[i]?.w) }))
  return out as T
}
const listOf = (v: unknown): unknown[] | undefined => (Array.isArray(v) ? (v as unknown[]) : undefined)
/** One exercise's plan. Its backups' own plans (`subCfg`) are other exercises', and stay as they are. */
export const mapTargetWeights = <T extends ExCfg | null | undefined>(
  cfg: T,
  c: Conv,
  prev?: unknown,
  cInc: Conv = c
): T => {
  if (!cfg || typeof cfg !== 'object') return cfg
  const p: Obj = objOf(prev) || {}
  const out: Obj = { ...cfg }
  if (out.weight != null) out.weight = c(out.weight, p.weight)
  // A per-exercise increment is a load too — 2.5 kg is 5 lb, not 2.5 lb.
  if (numberOf(out.inc) > 0 && (out.mode == null || out.mode === 'reps')) out.inc = cInc(out.inc, p.inc)
  // The step a session's back-off sets were built with is that same increment.
  if (numberOf(out.backoffStep) > 0) out.backoffStep = cInc(out.backoffStep, p.backoffStep)
  const warmup = listOf(out.warmup)
  if (warmup)
    out.warmup = warmup.map((w, i) => {
      const o = objOf(w)
      return o && o.weight != null ? { ...o, weight: c(o.weight, objOf(listOf(p.warmup)?.[i])?.weight) } : w
    })
  // Warm-ups of your own at fixed weights (warmup-ramp.ts); the bar and percent rows hold none.
  const own = listOf(out.warmupRows)
  if (own)
    out.warmupRows = own.map((row, i) => {
      const o = objOf(row)
      return o?.w != null ? { ...o, w: c(o.w, objOf(listOf(p.warmupRows)?.[i])?.w) } : row
    })
  // A pyramid's own weight per set; 0 ("no plan for this set") stays 0.
  const pw = listOf(out.pyramidWeight)
  if (pw) out.pyramidWeight = pw.map((w, i) => (numberOf(w) > 0 ? c(w, listOf(p.pyramidWeight)?.[i]) : w))
  return out as T
}
export const mapEntryWeights = <T extends Partial<Entry> | null | undefined>(
  e: T,
  c: Conv,
  prev?: unknown,
  cInc: Conv = c
): T => {
  if (!e || typeof e !== 'object') return e
  const p = (objOf(prev) || {}) as Partial<Entry>
  return {
    ...e,
    ...(e.topW != null ? { topW: c(e.topW, p.topW) } : {}),
    ...(e.target ? { target: mapTargetWeights(e.target, c, p.target, cInc) } : {}),
    // The plan the entry was built from (session-start.ts) carries the routine's weight too.
    ...(e.planned ? { planned: mapTargetWeights(e.planned, c, p.planned, cInc) } : {}),
    ...(Array.isArray(e.sets) ? { sets: e.sets.map((s, i) => mapSetWeights(s, c, p.sets?.[i])) } : {}),
    // The sets an easy session leaves to you (easy-session.ts).
    ...(Array.isArray(e.optional?.sets)
      ? {
          optional: {
            ...e.optional,
            sets: e.optional.sets.map((s, i) => mapSetWeights(s, c, p.optional?.sets?.[i])),
            ...(Array.isArray(e.optional.lighter)
              ? { lighter: e.optional.lighter.map(x => ({ w: numberOf(c(x.w)), from: numberOf(c(x.from)) })) }
              : {})
          }
        }
      : {})
  }
}
// A bar is a stamped object, not a number: the 45 lb bar IS the 20 kg bar (44.1 lb), so an
// override that equals the old unit's default for that bar type drops out and the new unit's
// default takes over — 45 lb → 20 kg, not 20.5, which with a kg plate set would leave every row
// "1 kg short". An explicit 0 ("no bar", bar.ts) stays 0. A custom bar converts like any
// other weight (a 33 lb women's bar → 15 kg), and drops out too if it lands on the new default.
// Your own bars (S.barDefaults, kept per unit) count as the new unit's default: an override that
// lands on the bar you set for the type there drops out, and a standard bar stays a standard bar
// (20 kg → 45 lb) even when your lb default for the type is something else.
const convBarWeights = (
  bw: unknown,
  from: string,
  to: string,
  own: BarState['barDefaults'],
  convOf: (id: string) => Conv = () => v => convertWeight(v, from, to)
): Record<string, unknown> => {
  const out: Record<string, unknown> = {}
  for (const [id, v] of Object.entries(objOf(bw) || {})) {
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) continue
    if (v === 0) {
      out[id] = 0
      continue
    }
    const eq = EXIDX[id]?.eq
    const c = eq && v === defaultBarWeight(eq, from) ? defaultBarWeight(eq, to) : convOf(id)(v)
    if (eq && c === barTypeWeight({ unit: to, barDefaults: own }, eq)) continue
    out[id] = c
  }
  return out
}

/** A new state object with every weight expressed in `to`, and `unit` set to it. */
export function convertStateUnit(S: State, to: 'kg' | 'lb'): State {
  const from = S.unit || 'kg'
  if (from === to) return S
  const grid: Conv = v => convertWeight(v, from, to)
  // A pinned exercise (#657) converts exactly, so its own unit still reads the numbers it showed:
  // a 35 kg dumbbell on a profile switched to lb is 77.1618, not 77 (which reads 34.9 kg). One
  // pinned to the unit the profile is switching to lands back on that unit's own numbers.
  const convOf = (id: string | undefined): Conv => {
    const pin = exUnitPin(S, id)
    return pin ? v => convertExact(v, from, to, pin === to ? EXACT_VIEW : EXACT_STORE) : grid
  }
  // A step is not a load on the bar: its usual counterpart, else exact to the hundredth. The plate
  // grid made a 0.1 kg step 0 lb (and so the default again) and a 2.5 kg one 5.5 lb.
  const incOf = (id: string | undefined): Conv =>
    exUnitPin(S, id) ? v => convertStep(v, from, to) : v => convertStep(v, from, to, 2)
  // The plans of a slot's backups (`subCfg`, by exercise) each go by the backup's own rules, not by those of
  // the exercise it stands in for. Only here: ex-unit.ts leaves them in the profile's unit (mapTargetWeights).
  const convBackups = <C extends ExCfg | null | undefined>(cfg: C): C => {
    const plans = objOf(cfg?.subCfg)
    if (!plans || Array.isArray(plans)) return cfg
    const subCfg = Object.fromEntries(
      Object.entries(plans).map(([id, plan]) => [id, mapTargetWeights(plan as ExCfg, convOf(id), null, incOf(id))])
    )
    return { ...cfg, subCfg }
  }
  const convEntry = (e: Entry): Entry => {
    const out = mapEntryWeights(e, convOf(e?.id), null, incOf(e?.id))
    return out?.target ? { ...out, target: convBackups(out.target) } : out
  }
  const convTarget = <C extends ExCfg>(cfg: C): C =>
    convBackups(mapTargetWeights(cfg, convOf(cfg?.id), null, incOf(cfg?.id)))
  const bw = <V>(v: V): V | number => convertBodyWeight(v, from, to)
  // A session carries its body weight of the day and a cached total volume; History rows, the
  // detail header, the month calendar and the heatmap tooltips read those rather than summing
  // sets, so they must move with the sets or show kg totals under an lb label (QA C11). The
  // volume is re-added from the converted sets, so it agrees with the set list to the number.
  const convSession = (s: Workout): Workout => {
    const out = { ...s, entries: (s.entries || []).map(convEntry) }
    if (out.bw != null) out.bw = bw(out.bw)
    // What the editor of a logged workout opened with (lib/session-edit.ts): a Save holds `bw` against it.
    if (out.editBase?.bw != null) out.editBase = { ...out.editBase, bw: bw(out.editBase.bw) }
    if (Number.isFinite(out.vol)) out.vol = workoutVolume({ entries: out.entries.filter(e => Array.isArray(e?.sets)) })
    return out
  }
  const out: State = { ...S, unit: to }
  // Each reading of a day (weigh-ins.ts) is converted, and the day's value is worked out from them. What a scale
  // measured (`seen`, `body`) is in kg always.
  if (Array.isArray(S.bodyweight)) {
    const readings = readingRecords(S.bodyweight, dailyModeOf(S)).map(({ id, data }) => {
      const o = objOf(data)
      return { id, data: o?.w != null ? { ...o, w: bw(o.w) } : data }
    })
    out.bodyweight = daysFrom(readings, dailyModeOf(S)) as State['bodyweight']
  }
  if (S.targetW != null) out.targetW = bw(S.targetW)
  // A weekly-rate corridor in the profile's unit (#759) moves with it, to the hundredth: 0.25 kg a
  // week is 0.55 lb, and a tenth would make it 0.6. One in percent of body weight holds no weight.
  const goal = objOf(S.rateGoal)
  if (goal && goal.by === 'w') {
    const r = (v: unknown) => Math.round((to === 'lb' ? numberOf(v) * LB_PER_KG : numberOf(v) / LB_PER_KG) * 100) / 100
    out.rateGoal = { ...goal, lo: r(goal.lo || 0), hi: r(goal.hi || 0) }
  }
  if (S.exWeights)
    out.exWeights = Object.fromEntries(
      Object.entries(S.exWeights).map(([k, v]) => [
        k,
        v && typeof v === 'object' ? { ...v, w: convOf(k)(v.w) } : convOf(k)(v)
      ])
    ) as State['exWeights']

  if (S.barWeights)
    out.barWeights = convBarWeights(S.barWeights, from, to, S.barDefaults, convOf) as State['barWeights']
  // The plate inventory (S.plates) is carried over as it is, not converted: it is kept per unit
  // (plates.ts), because a 45 lb plate does not become a 20.4 kg one. After the switch the
  // rows load from the new unit's own list, or the standard set until you count yours, and
  // switching back finds the old list as you left it. The dumbbell list (S.dumbbells) and your
  // bars (S.barDefaults) are kept per unit the same way. The load kinds (S.loadKind) and what a
  // dumbbell weight means (S.dbLoad) hold no weight.
  if (Array.isArray(S.routines)) out.routines = S.routines.map(r => ({ ...r, ex: (r.ex || []).map(convTarget) }))
  if (Array.isArray(S.workouts)) out.workouts = S.workouts.map(convSession)
  if (S.active) out.active = convSession(S.active)
  return out
}

type Loose = Record<string, unknown>
/** A copy in the unit of `lead`: converted, or only relabelled where the last switch of `lead` kept the numbers
    (`unitSet.convert === false`). The very same one when the units agree already. */
export function inUnitOf<T extends Loose | null | undefined>(copy: T, lead: Loose | null | undefined): T {
  const [from, to] = [copy, lead].map(S => (S?.unit === 'lb' ? 'lb' : 'kg'))
  if (!copy || from === to) return copy
  if ((lead?.unitSet as { convert?: boolean } | null | undefined)?.convert === false) return { ...copy, unit: to }
  // convertStateUnit reads only what a copy holds, whatever it holds.
  return convertStateUnit({ ...copy, unit: from } as unknown as State, to as 'kg' | 'lb') as unknown as T
}
