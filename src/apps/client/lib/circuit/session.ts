// The workout around a run: the stations read from its entries, and what was done written back.
import { isWarmupRow } from '@forklift/core/workout-model'
import { textOf } from '@forklift/core/text'
import type { Station } from './types.ts'

/**
 * The stations of a group in a running session: what each one asks for in one round. `mode` is
 * the exercise's own (reps, time, cardio); `sec` a timed station's own length in a circuit/AMRAP.
 *
 * A timed hold with "per side" (#1394) is two stations, left and right, each with its own
 * step: the hold is done once per side, so one station per round would run it once. `slot` and
 * `slots` say where each side's row sits in the round, which is how logStation writes two rows.
 */
type SessionEntry = {
  id?: string
  sets?: Record<string, unknown>[]
  target?: Record<string, unknown> | null
  skipped?: boolean
}
export function stationsOf(
  entries: readonly (SessionEntry | null | undefined)[] | null | undefined,
  unit: readonly number[] | null | undefined,
  modeOf?: ((ex: Record<string, unknown>) => string) | null
): Station[] {
  const out: Station[] = []
  for (const idx of unit ?? []) {
    const e: SessionEntry = entries?.[idx] ?? {}
    if (e.skipped) continue
    const rows = (e.sets ?? []).filter(s => !isWarmupRow(s))
    const target = e.target ?? {}
    const mode = modeOf ? modeOf({ ...target, id: e.id }) : textOf(target.mode || 'reps')
    const base = rows.filter(s => s.done).length
    const perSide = mode === 'time' && !!target.side
    const sides: ('L' | 'R' | undefined)[] = perSide ? ['L', 'R'] : [undefined]
    sides.forEach((side, slot) => {
      const mine = side ? (rows.find(s => !s.done && s.side === side) ?? rows.find(s => s.side === side) ?? null) : null
      const first: Record<string, unknown> = mine ?? rows.find(s => !s.done) ?? rows[0] ?? {}
      out.push({
        idx,
        id: e.id,
        mode,
        reps: Math.max(0, Math.round(Number(first.r ?? target.reps) || 0)),
        w: Number(first.w) || 0,
        sec: Math.max(0, Math.round(Number(first.sec ?? target.sec) || 0)),
        // A carry or a sled station (#1011): its metres per round.
        m: Math.max(0, Math.round(Number(first.m ?? target.m) || 0)),
        // Rows already ticked before the clock started (by hand, or a run before this one): the
        // run's rounds are written after them, never over them.
        base,
        ...(side ? { side } : {}),
        slot,
        slots: sides.length,
        // The break between the two sides of a hold, as the exercise's own settings say.
        ...(side === 'L' ? { afterRest: sideRestOf(target) } : {})
      })
    })
  }
  return out
}

/** The brief pause between the sides of a per-side hold: its own number, else the 10 s switch. */
function sideRestOf(target: Record<string, unknown> | null | undefined): number {
  if (target?.sideRestOff === true) return 0
  const own = Math.round(Number(target?.sideRestSec)) || 0
  return own > 0 ? own : 10
}

/** The `nth` work row of an entry, with rows like its last one added when the plan had fewer. */
function workRow(e: { sets?: Record<string, unknown>[] }, nth: number): Record<string, unknown> | undefined {
  if (!Array.isArray(e.sets)) e.sets = []
  const rows = e.sets.filter(s => !isWarmupRow(s))
  while (rows.length <= nth) {
    const { done: _d, at: _a, rpe: _r, note: _n, ...shape } = rows.at(-1) ?? {}
    const row = { ...shape, done: false }
    e.sets.push(row)
    rows.push(row)
  }
  return rows[nth]
}

/**
 * Logs one finished station into the session entries (a draft): the r-th work row of the
 * station's exercise is ticked with the reps and weight it was done at, a timed one with the
 * seconds it ran, cardio with its minutes. Rows are added when the plan had fewer (AMRAP, and a
 * routine whose set count did not match the rounds).
 */
export function logStation(
  entries: readonly ({ sets?: Record<string, unknown>[] } | null | undefined)[] | null | undefined,
  station: Station,
  r: number,
  { reps, w, sec, at }: { reps: number; w?: number | null; sec: number; at: number }
): void {
  const e = entries?.[station.idx]
  if (!e) return
  // A per-side hold has one row per side per round (#1394): left, right, left, right.
  const row = workRow(e, (station.base || 0) + r * (station.slots || 1) + (station.slot || 0))
  if (!row) return
  row.done = true
  row.at = at
  // A hold's sides are separate rows, so each keeps its own duration and label.
  if (station.side) row.side = station.side
  if (station.mode === 'time') row.sec = Math.max(1, Math.round(sec))
  else if (station.mode === 'cardio') row.min = Math.max(0.1, Math.round(sec / 6) / 10)
  else if (station.mode === 'distance') {
    if (station.m > 0 && !(Number(row.m) > 0)) row.m = station.m
  } else row.r = Math.max(0, Math.round(reps))
  if (station.mode !== 'cardio' && w != null) row.w = w
}

/** The work rows a finished run left unticked go: the circuit is over, nothing is owed. */
export function trimUnlogged(
  entries: readonly ({ sets?: Record<string, unknown>[]; skipped?: boolean } | null | undefined)[] | null | undefined,
  unit: readonly number[] | null | undefined
): void {
  for (const idx of unit ?? []) {
    const e = entries?.[idx]
    // A skipped one keeps its rows, to come back with.
    if (!e || e.skipped || !Array.isArray(e.sets)) continue
    e.sets = e.sets.filter(s => isWarmupRow(s) || s.done)
  }
}
