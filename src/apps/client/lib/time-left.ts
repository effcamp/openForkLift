// The time a workout still takes (core/time-left.ts), with what the app knows on top: how long a group
// that runs on the clock lasts (lib/circuit.ts).
import { modeOf } from '@forklift/core/history'
import type { Entry, SetRow, State, Workout } from '@forklift/core/model'
import { supersetMeta } from '@forklift/core/superset-meta'
import {
  sessionMinutes as minutesOf,
  setSec,
  timeLeft as leftOf,
  type ClockRule,
  type Pace
} from '@forklift/core/time-left'
import { isWarmupRow } from '@forklift/core/workout-model'
import { capOf, circuitOf, PREP_SEC, stationsOf, stepAt, stepCount, type RunCfg } from './circuit.ts'

const workRows = (e: Entry | undefined): SetRow[] => (e?.sets ?? []).filter(r => !isWarmupRow(r))

/** What is left of a circuit, AMRAP, EMOM or intervals, in seconds: its steps after the ones logged. */
export const clockLeft: ClockRule = (active, unit) => {
  const { entries } = active
  const cfg = circuitOf(entries, unit, { onTarget: true })
  const sg = entries.find((_e, i) => i === unit[0])?.sg
  // Once a run is over its open rows are gone, and one added by hand is a set like any other.
  const runs = Array.isArray(active.circuits) ? (active.circuits as { sg?: string | null }[]) : []
  if (!cfg || runs.some(c => c.sg === sg)) return null
  const stations = stationsOf(entries, unit, modeOf)
  const rows = stations.filter(s => s.slot === 0).flatMap(s => workRows(entries[s.idx]))
  const done = rows.filter(r => r.done)
  const cap = capOf(cfg)
  if (cap !== null) {
    if (!stations.length) return 0
    const at = done.flatMap(r => (r.at ? [r.at] : []))
    return at.length ? Math.max(0, cap - (Math.max(...at) - Math.min(...at)) / 1000) : PREP_SEC + cap
  }
  if (done.length === rows.length) return 0

  const run: RunCfg = { ...cfg, roundRest: supersetMeta(entries, unit, { onTarget: true }).rest }
  const steps = stepCount(run, stations.length, stations)
  let sec = 0
  let worked = 0
  for (let i = 0; i < steps; i++) {
    const step = stepAt(run, stations, i)
    if (!step) break
    const entry = entries[stations[step.m]?.idx ?? -1]
    // A station without a length of its own ends when you say so: as long as its set takes.
    if (worked >= done.length) sec += step.sec ?? (entry ? setSec(entry, workRows(entry)[0] ?? {}) : 0)
    if (step.k === 'work') worked++
  }
  return sec
}

/** The milliseconds the workout still takes at `now`, or null when nothing is left to do. */
export const timeLeft = (
  S: Partial<State>,
  active: Partial<Workout> & Pick<Workout, 'entries'>,
  now?: number
): number | null => leftOf(S, active, { clock: clockLeft, ...(now === undefined ? {} : { now }) })

/** The minutes a session that hasn't started takes, from its entries (core/session-start.ts builds them). */
export const sessionMinutes = (S: Partial<State>, entries: readonly Entry[], pace?: Pace): number =>
  minutesOf(S, entries, clockLeft, pace)
