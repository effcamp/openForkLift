// "Repeat today" (#58): a saved workout's exercises, in its order and with its supersets, as the
// entries of a new freestyle session — each row seeded from what was logged in THAT workout, not
// from the latest time the exercise was done. The source record is never touched; it stays what
// was logged that day.
//
// The exercise setup is the one "Save as routine" copies (routineFromSession: per-side, time,
// cardio, warm-up count, the superset groups renumbered, session-only fields gone). The rows are
// built the way a freestyle exercise added mid-workout builds them (Workout.tsx), with history
// narrowed to this one entry of this one workout, so "last time" is that day.
import { EXIDX } from '@forklift/core/exercises'
import { routineFromSession } from './session-routines.ts'
import { buildSets, applyIntensifierPlan, modeOf, setsFromRows } from '@forklift/core/history'
import { isWarmupRow } from '@forklift/core/workout-model'
import { dropGrid } from '@forklift/core/plates'
import { ownedWeightsFor, rowsOnOwned } from '@forklift/core/dumbbells'
import { weightIncrement, defaultIncrement } from '@forklift/core/progression'
import type { Entry, ExCfg, SetRow, State, Workout } from '@forklift/core/model'

/** A new session's entry: the exercise, its superset, the frozen setup and unchecked rows. */
export interface RepeatEntry extends Entry {
  id: string
  sg?: string
  target: ExCfg
  plan: null
  sets: SetRow[]
}

const sourceEntries = (w: Workout | null | undefined): Entry[] =>
  (Array.isArray(w?.entries) ? w.entries : []).filter((entry: Entry | null | undefined) => entry?.sets?.length)

// Repeating an easy day (core/easy-session.ts) is repeating what was lifted: straight sets at those weights, which count
// here though they say nothing about the next targets.
function asLogged(w: Workout): Workout {
  if (w?.easy !== true) return w
  const { easy: _day, ...day } = w
  const entries = sourceEntries(w).map(entry => {
    if (entry.easy !== true) return entry
    const { easy: _easy, planned: _plan, ...logged } = entry
    const { intensifier: _hard, backoffSets: _backoff, ...target } = entry.target ?? {}
    return { ...logged, target }
  })
  return { ...day, entries }
}

/**
 * The new session's entries (every row unchecked), and how many exercises were left out because
 * they no longer exist (a deleted custom exercise).
 */
export function repeatSessionEntries(
  st: State,
  workout: Workout,
  { exists = (id: string) => !!EXIDX[id] }: { exists?: (id: string) => boolean } = {}
): { entries: RepeatEntry[]; skipped: number } {
  const w = asLogged(workout)
  const src = sourceEntries(w)
  let ex
  try {
    ex = routineFromSession(w, w?.name, st?.routines).ex
  } catch {
    return { entries: [], skipped: 0 }
  }
  const entries: RepeatEntry[] = []
  let skipped = 0
  ex.forEach((copied, i) => {
    const source = src[i]
    if (!exists(copied.id)) {
      skipped++
      return
    }
    const { sg, ...setup } = copied
    // As many work sets as were logged that day, done ones — the copy for a routine takes the
    // plan's count, but repeating a day means the day: the bonus set, or the set skipped.
    // A per-side timed hold logs a left and a right row per set (setsFromRows).
    const done = setsFromRows(
      setup,
      (source?.sets || []).filter((row: SetRow | null | undefined) => row?.done && !isWarmupRow(row)).length
    )
    const cfg = { ...setup, ...(done ? { sets: done } : {}) }
    const step = modeOf(cfg) === 'reps' ? weightIncrement(cfg, st?.unit) : defaultIncrement(cfg.id, st?.unit)
    // Only this entry of this workout is history here, so a later session of the same exercise,
    // or the same exercise twice in one workout, does not seed the rows.
    const only = { ...st, workouts: [{ ...w, entries: [source] as Entry[] }] }

    const owned = modeOf(cfg) === 'reps' ? ownedWeightsFor(st, cfg) : null
    const sets = applyIntensifierPlan(
      rowsOnOwned(buildSets(only, cfg, { step, preferLast: true }), owned),
      cfg,
      dropGrid(st, cfg)
    ).map(row => ({ ...row, done: false }))
    entries.push({ id: cfg.id, ...(sg ? { sg } : {}), target: { ...cfg }, plan: null, sets })
  })
  return { entries: regroup(entries), skipped }
}

// A superset whose other half was skipped is one exercise on its own, not a group of one.
function regroup(entries: RepeatEntry[]): RepeatEntry[] {
  return entries.map((entry, i) => {
    if (!entry.sg) return entry
    const paired = entries[i - 1]?.sg === entry.sg || entries[i + 1]?.sg === entry.sg
    if (paired) return entry
    const { sg: _sg, ...rest } = entry
    return rest
  })
}
