// The time a workout still takes (core/time-left.ts), with what the app knows on top: how long a group
// that runs on the clock lasts (lib/circuit.ts).
import { modeOf } from '@forklift/core/history'
import type { Entry, SetRow, State, Workout } from '@forklift/core/model'
import { supersetMeta } from '@forklift/core/superset-meta'
import {
  sessionMinutes as minutesOf,
  setSec,
  timeLeft as leftOf,
  type Clocked,
  type ClockRule,
  type Pace
} from '@forklift/core/time-left'
import { isWarmupRow } from '@forklift/core/workout-model'
import {
  capOf,
  circuitOf,
  PREP_SEC,
  runStep,
  stationsOf,
  stepAt,
  stepCount,
  type Run,
  type RunCfg,
  type Station
} from './circuit.ts'

const workRows = (e: Entry | undefined): SetRow[] => (e?.sets ?? []).filter(r => !isWarmupRow(r))

// How long a station takes that ends when you say so: as long as its set.
function openSec(entries: readonly Entry[], station: Station | undefined): number {
  const entry = station && entries[station.idx]
  return entry ? setSec(entry, workRows(entry)[0] ?? {}) : 0
}

/** What a run's clock has left at `now`, to the second. */
function runLeft(entries: readonly Entry[], run: Run, now: number): Clocked {
  const at = run.paused ?? now
  const step = runStep(run)
  const open = openSec(entries, run.stations[step?.m ?? -1])
  const passed = (at - run.at) / 1000
  const here = Math.max(0, (step?.sec ?? open) - passed)
  if (run.capEndsAt !== null) return clocked(Math.max(0, (run.capEndsAt - at) / 1000))
  const cap = capOf(run.cfg)
  if (cap !== null) return clocked(here + cap)
  let left = here
  for (let i = run.i + 1, next = stepAt(run.cfg, run.stations, i); next; next = stepAt(run.cfg, run.stations, ++i))
    left += next.sec ?? openSec(entries, run.stations[next.m])
  return clocked(left)
}
const clocked = (left: number): Clocked => ({ left, step: left, running: true })

/**
 * What is left of a circuit, AMRAP, EMOM or intervals. `run` is the clock that is on, if there is one
 * (store/useCircuit.ts); without it, its steps after the ones logged.
 */
export const clockRule =
  (run: Run | null = null, now: number = Date.now()): ClockRule =>
  (active, unit) => {
    const { entries } = active
    const cfg = circuitOf(entries, unit, { onTarget: true })
    const sg = entries.find((_e, i) => i === unit[0])?.sg
    if (!cfg) return null
    if (run && !run.ended && run.sg === (sg ?? null)) return runLeft(entries, run, now)
    // Once a run is over its open rows are gone, and one added by hand is a set like any other.
    const runs = Array.isArray(active.circuits) ? (active.circuits as { sg?: string | null }[]) : []
    if (runs.some(c => c.sg === sg)) return null
    const stations = stationsOf(entries, unit, modeOf)
    const rows = stations.filter(s => s.slot === 0).flatMap(s => workRows(entries[s.idx]))
    const done = rows.filter(r => r.done)
    const cap = capOf(cfg)
    if (cap !== null) {
      if (!stations.length) return { left: 0, step: 0 }
      const at = done.flatMap(r => (r.at ? [r.at] : []))
      if (!at.length) return { left: PREP_SEC + cap, step: PREP_SEC }
      // Its clock went on from the first tick, and does until the cap.
      const left = Math.max(0, cap - (Math.max(...at) - Math.min(...at)) / 1000)
      return { left, step: left }
    }
    if (done.length === rows.length) return { left: 0, step: 0 }

    const runCfg: RunCfg = { ...cfg, roundRest: supersetMeta(entries, unit, { onTarget: true }).rest }
    const steps = stepCount(runCfg, stations.length, stations)
    let left = 0
    let first = 0
    let worked = 0
    for (let i = 0; i < steps; i++) {
      const step = stepAt(runCfg, stations, i)
      if (!step) break
      if (worked >= done.length) left += step.sec ?? openSec(entries, stations[step.m])
      if (step.k !== 'work') continue
      if (worked === done.length) first = left
      worked++
    }
    return { left, step: first }
  }

/** The milliseconds the workout still takes at `now`, or null when nothing is left to do. */
export function timeLeft(
  S: Partial<State>,
  active: Partial<Workout> & Pick<Workout, 'entries'>,
  { now = Date.now(), run = null }: { now?: number; run?: Run | null } = {}
): number | null {
  const mine = run && (run.wid === null || run.wid === active.id) ? run : null
  return leftOf(S, active, { clock: clockRule(mine, now), now })
}

/** The minutes a session that hasn't started takes, from its entries (core/session-start.ts builds them). */
export const sessionMinutes = (S: Partial<State>, entries: readonly Entry[], pace?: Pace): number =>
  minutesOf(S, entries, clockRule(), pace)
