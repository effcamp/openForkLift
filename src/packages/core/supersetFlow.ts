import { hasOpenSets, isOpen } from './cut-sets.ts'
import { supersetMeta } from './superset-meta.ts'
// Pure decisions for the active-workout superset flow. Keeping these independent of React and
// the stores makes the uneven-round and re-check rules explicit and directly testable.
import { isWarmupRow } from './workout-model.ts'
import { warmupRest } from './rest-defaults.ts'

/** A session entry, as far as the flow reads it. */
export interface FlowEntry {
  id?: string
  sets?: ({ done?: boolean; restSec?: unknown } & Record<string, unknown>)[]
  target?: FlowTarget | null
  skipped?: boolean
  /** It joined its superset halfway: how many more sets it had done than the others rounds (live-supersets.ts). */
  ahead?: number
}
/** The rest settings an exercise may carry on its target. */
export interface FlowTarget {
  restSec?: unknown
  restOff?: unknown
  nextRestSec?: unknown
  nextRestOff?: unknown
  warmupRestSec?: unknown
  warmupRestOff?: unknown
  sideRestSec?: unknown
  sideRestOff?: unknown
  sg?: string | null
  sgName?: string
  sgRest?: number
}
type Entries = readonly (FlowEntry | null | undefined)[]
/** A group of entry indices moved through together: a superset, or one plain exercise. */
type Unit = readonly number[]

// Array.isArray, without widening a readonly list to any[].
const isList = <T>(v: readonly T[] | null | undefined): v is readonly T[] => Array.isArray(v)

const hasWork = (entries: Entries, idx: number): boolean => hasOpenSets(entries[idx])

/**
 * The unit Prev (`dir` -1) or Next (+1) lands on from unit `from` in Cards and Focus, or -1 at
 * either end. With "Skip completed exercises" (#523, `skipDone`) it jumps over units whose every
 * set is done; when everything that way is done it takes the next one after all, so the buttons
 * and the swipe still step through a finished session.
 */
export function stepUnitIndex(
  entries: Entries,
  units: readonly Unit[] | null | undefined,
  from: number,
  dir: number,
  skipDone: boolean = false
): number {
  const n = from + dir
  if (!isList(units) || n < 0 || n >= units.length) return -1
  if (!skipDone) return n
  for (let i = n; i >= 0 && i < units.length; i += dir)
    if ((units[i] ?? []).some(idx => hasWork(entries, idx))) return i
  return n
}

// Return the first unfinished navigation unit after the current one, wrapping once so a user
// who completed units out of order is never offered workout completion while earlier work remains.
export function nextUnfinishedUnit<U extends Unit>(
  entries: Entries | null | undefined,
  units: readonly U[] | null | undefined,
  fromIdx: number
): U | null {
  if (!isList(entries) || !isList(units) || units.length === 0) return null
  const current = units.findIndex(unit => unit.includes(fromIdx))
  const ordered = current < 0 ? units : [...units.slice(current + 1), ...units.slice(0, current)]
  return ordered.find(unit => unit.some(idx => hasWork(entries, idx))) ?? null
}

// The current exercise may be one member of a contiguous superset. Insert after that complete
// navigation unit; invalid/empty state safely falls back to the end of the entry list.
export function insertionIndexAfterCurrentUnit(
  units: readonly Unit[] | null | undefined,
  currentIndex: number,
  entryCount: unknown
): number {
  const length = Math.max(0, Number(entryCount) || 0)
  if (!isList(units) || units.length === 0) return length
  const unit = units.find(candidate => candidate.includes(currentIndex))
  if (!unit?.length) return length
  return Math.min(length, Math.max(...unit) + 1)
}

// A completion is new progress only when it takes this exercise beyond the largest number of
// simultaneously completed sets seen in this mounted session. Uncheck/re-check therefore does
// not repeat navigation or rest side effects, while completing an added set still can.
export function setProgressHighWater(
  entry: FlowEntry | null | undefined,
  previous: number = 0
): { isNew: boolean; highWater: number } {
  const done = entry?.sets?.reduce((count, set) => count + (set.done ? 1 : 0), 0) || 0
  return { isNew: done > previous, highWater: Math.max(previous, done) }
}

/**
 * Whether completing a set should start a rest timer.
 *
 * A rest belongs after every completed set — the last set of an exercise included, because
 * another exercise follows it and you rest before that one too. The only set with nothing
 * left to time is the last set of the last exercise, where the session is over.
 *
 * Ordinary exercises used to "finish quietly" instead: an exercise started no rest on its
 * closing set, so a two-set exercise timed one rest instead of two (issue #3) and a rest
 * never carried across the gap into the next exercise. Supersets already did it this way.
 */
export function restAfterSet({ unitDone, lastUnit }: { unitDone: boolean; lastUnit: boolean }): boolean {
  return !unitDone || !lastUnit
}

/**
 * Whether re-checking an already-completed set should start a rest.
 *
 * The high-water rule deliberately swallows a re-check so that unchecking and re-checking
 * finished work does not replay navigation or reopen sheets. But a re-check is still you
 * telling the app a set is done, and that is the other half of issue #3 — "after the first
 * set, sometimes a break doesn't appear". That is what it looks like when you uncheck a set
 * to correct the reps after its rest has already run out: nothing times the rest you are
 * actually about to take.
 *
 * So: fill a gap, never disturb a rest that is already counting down. A timer that is running
 * belongs to the set you finished most recently, which is a better answer than restarting it.
 */
export function restOnRecheck({
  timerRunning,
  unitDone,
  lastUnit
}: {
  timerRunning: boolean
  unitDone: boolean
  lastUnit: boolean
}): boolean {
  return !timerRunning && restAfterSet({ unitDone, lastUnit })
}

/**
 * How long the rest after a completed set should run, in seconds.
 *
 * An exercise may carry its own `restSec` in its target (issue #10) — a heavy triple and a set
 * of curls do not want the same break. One that carries none inherits `defaultRestSec`: seconds
 * for all, or a function of the exercise and its settings (main lifts, accessories and cardio rest
 * differently, rest-defaults.ts defaultRest).
 *
 * `unit` is the superset group the set belongs to, as entry indices — a plain exercise is a
 * group of one. A group rests once, after the round, so it takes the LONGEST rest any of its
 * members asked for: the shortest would send you back to the bar before the member that needs
 * the most recovery is ready.
 *
 * A default of 0 is the rest timer turned off (v1.2.11). That silences the members that
 * have no rest of their own, but an exercise that explicitly asks for one still gets it — the
 * setting is a default, and this field overrides the default.
 */
export function restSecFor(
  entries: Entries | null | undefined,
  unit: Unit | null | undefined,
  defaultRestSec: number | ((exId: string | undefined, target?: FlowTarget | null) => number),
  setRest: { idx: number; sec: number } | null = null
): number {
  const fallback = (e?: FlowEntry | null) =>
    Math.max(0, (typeof defaultRestSec === 'function' ? defaultRestSec(e?.id, e?.target) : defaultRestSec) || 0)
  const idxs = isList(unit) && unit.length ? unit : []
  if (!idxs.length) return fallback()
  // A superset with a rest of its own (#292) rests exactly that after each round.
  if (idxs.length > 1) {
    const { rest } = supersetMeta(entries, idxs, { onTarget: true })
    if (rest > 0) return rest
  }
  return idxs.reduce((longest, idx) => {
    // `setRest` is the ticked set's own rest ({ idx, sec }, a pyramid set): it stands in for
    // that member's exercise rest, and a superset still takes the longest of the group.
    const own = setRest?.idx === idx && setRest.sec > 0 ? setRest.sec : ownExerciseRest(entries?.[idx]?.target)
    return Math.max(longest, own ?? fallback(entries?.[idx]))
  }, 0)
}

/**
 * An exercise's own rest after its work sets: its `restSec`, 0 when it is set to "No timer"
 * (`restOff`, Discord: a 0:00 rest used to mean "the default", so there was no way to say none),
 * or null when it has none of its own and the default applies. Older apps don't know `restOff`
 * and read such an exercise as following the default, which is what it did before. A time picked
 * on one of them next to a restOff it kept wins: it is the newer choice.
 */
export function ownExerciseRest(target: FlowTarget | null | undefined): number | null {
  const v = Math.round(Number(target?.restSec)) || 0
  if (v > 0) return v
  return target?.restOff === true ? 0 : null
}

/**
 * The rest after the last set of an exercise (or a superset's last round), into the next one
 * (D#487): walking to another machine, loading another bar. The exercise's own `nextRestSec`
 * (`nextRestOff` for "No timer"), the longest across a superset; else the profile's
 * (Settings > Workout, `profileSec`, 0 = no timer); else null, which means "like the work sets",
 * the rest every exercise took into the next before this existed.
 */
export function transitionRestFor(
  entries: Entries | null | undefined,
  unit: Unit | null | undefined,
  profileSec: unknown
): number | null {
  const idxs = isList(unit) && unit.length ? unit : []
  let own: number | null = null
  for (const idx of idxs) {
    const tg = entries?.[idx]?.target
    const v = Math.round(Number(tg?.nextRestSec)) || 0
    if (v > 0) own = Math.max(own ?? 0, v)
    else if (tg?.nextRestOff === true) own = Math.max(own ?? 0, 0)
  }
  if (own !== null) return own
  return typeof profileSec === 'number' && Number.isFinite(profileSec) && profileSec >= 0
    ? Math.round(profileSec)
    : null
}

/**
 * The rest a completed set earns when it was a warm-up ramp set.
 *
 * Ramp sets are light and short, so an exercise may carry its own `warmupRestSec` in its target
 * next to `restSec`. It applies between ramp sets only: the break after the LAST ramp set, into
 * the first work set, is `workRestSec` (the value restSecFor resolved), because that is the rest
 * the first heavy set actually needs. An exercise without the field falls back to `profileSec`,
 * the profile's warm-up rest (S.warmupRestSec), which is half of `workRestSec` until one is picked
 * (rest-defaults.ts warmupRest).
 */
export function warmupRestSecFor(
  entry: FlowEntry | null | undefined,
  setIdx: number,
  workRestSec: number,
  profileSec: unknown
): number {
  const sets = Array.isArray(entry?.sets) ? entry.sets : []
  const set = sets[setIdx]
  if (!set || !isWarmupRow(set)) return workRestSec
  const next = sets.find((_, i) => i > setIdx && isOpen(entry, i))
  if (!next || !isWarmupRow(next)) return workRestSec
  // "No timer" between ramp sets: an optional `warmupRestOff` (set in the exercise's settings).
  if (entry?.target?.warmupRestOff === true) return 0
  const own = Number(entry?.target?.warmupRestSec)
  if (own > 0) return own
  return warmupRest(profileSec, workRestSec)
}

/**
 * One set's own rest, picked from its set menu for this session (#609), or null for none.
 * 0 is a real choice ("No timer"), so only a missing or broken field means "as the exercise".
 */
export function ownSetRest(row: { restSec?: unknown } | null | undefined): number | null {
  const v = row?.restSec
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v) : null
}

/**
 * The break between the two sides of one per-side set, or null for none. An exercise may set its
 * own `sideRestSec` (optional, Discord "set-specific rest timers"). Without it nothing changes:
 * a timed hold pauses `switchSec` (capped at the set's rest, and none with the rest switched off),
 * and a reps set has no break between its sides, as before the field existed. `sideRestOff`
 * is "no timer" for a hold that wants its switch pause gone but keeps its set rest (#636).
 * `ownSec` is the set's own rest from its menu (ownSetRest, #609): given, it is this one set's
 * pause between its sides too (0 = none), before anything the exercise says (#853).
 */
export function sideRestFor(
  target: FlowTarget | null | undefined,
  {
    timed,
    restAfter = 0,
    switchSec = 0,
    ownSec = null
  }: { timed: boolean; restAfter?: number; switchSec?: number; ownSec?: number | null }
): number | null {
  if (typeof ownSec === 'number' && Number.isFinite(ownSec) && ownSec >= 0)
    return ownSec > 0 ? Math.round(ownSec) : null
  if (target?.sideRestOff === true) return null
  const own = Math.round(Number(target?.sideRestSec)) || 0
  if (own > 0) return own
  if (timed && restAfter > 0) return Math.min(switchSec, restAfter)
  return null
}

// Decide where a newly completed superset set goes next. Spent members are skipped, including
// across the wrap. A round ends when no later member in display order has work left; this makes
// the last *active* member the boundary rather than blindly using the group's last array index.
export function supersetFlowStep(
  entries: Entries | null | undefined,
  unit: Unit | null | undefined,
  fromIdx: number
): { unitDone: boolean; roundDone: boolean; nextIdx: number | null } | null {
  if (!isList(entries) || !isList(unit) || unit.length <= 1) return null
  const pos = unit.indexOf(fromIdx)
  if (pos < 0) return null

  const unitDone = !unit.some(idx => hasWork(entries, idx))
  if (unitDone) return { unitDone: true, roundDone: false, nextIdx: null }

  const wrapped = [...unit.slice(pos + 1), ...unit.slice(0, pos + 1)]
  const nextIdx = wrapped.find(idx => hasWork(entries, idx)) ?? null
  const roundDone = !unit.slice(pos + 1).some(idx => hasWork(entries, idx))
  return { unitDone: false, roundDone, nextIdx }
}

type Counted = Pick<FlowEntry, 'sets' | 'ahead'> | null | undefined

/** The rounds an exercise has done with its superset, by its ticked sets; `warm` counts the warm-ups too. */
const roundsDone = (entry: Counted, warm: boolean): number =>
  (entry?.sets ?? []).filter(s => s.done && (warm || !isWarmupRow(s))).length - (entry?.ahead ?? 0)

/** The same by its work sets alone. */
export const workSetsDone = (entry: Counted): number => roundsDone(entry, false)

/**
 * Whether set `i` of `idx`, just ticked, starts a round of its superset: it is ahead of an exercise after it
 * that still has work. One ticked late, after the others of its round, is not, and that round's rest runs on.
 */
export function opensRound(entries: Entries, unit: Unit, idx: number, i: number): boolean {
  const warm = isWarmupRow(entries[idx]?.sets?.[i])
  const rounds = (at: number) => roundsDone(entries[at], warm)
  return unit.slice(unit.indexOf(idx) + 1).some(at => hasWork(entries, at) && rounds(idx) > rounds(at))
}

/**
 * Where the marker goes once `idx` is skipped: it stays when it stands on another exercise with work left,
 * else on to the superset's next member, else to the next unfinished unit. With nothing left it stays.
 */
export function markerAfterSkip(entries: Entries, units: readonly Unit[], idx: number, cur: number): number {
  const unit = units.find(u => u.includes(idx))
  if (!unit?.includes(cur) || hasWork(entries, cur)) return cur
  return supersetFlowStep(entries, unit, idx)?.nextIdx ?? nextUnfinishedUnit(entries, units, idx)?.[0] ?? cur
}

/**
 * The kind of rest a ticked set starts (#165), for the sound at its end: 'exercise' once the unit
 * is done and another one follows, 'superset' between the rounds of a superset, 'warmup' after a
 * warm-up set, 'work' between working sets. Settings → Sound can give each its own.
 */
export type RestKind = 'exercise' | 'superset' | 'warmup' | 'work'
export function restKindAfter({
  row,
  unitDone = false,
  superset = false
}: {
  row?: unknown
  unitDone?: boolean
  superset?: boolean
}): RestKind {
  if (unitDone) return 'exercise'
  if (superset) return 'superset'
  if (row && isWarmupRow(row)) return 'warmup'
  return 'work'
}
