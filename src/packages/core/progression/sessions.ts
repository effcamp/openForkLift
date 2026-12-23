// Reading the log for progression: what a routine asked for, what a session did about it, and how
// many sessions in a row fell short. Nothing here knows a rule; where one differs, it is handed in.

import {
  modeOf,
  isBw,
  isPerSide,
  entryExcluded,
  entryRoutineId,
  lastAcrossRoutines,
  restPauseGoal
} from '../history.ts'
import { isAssisted, isLoadedEq } from '../exercises.ts'
import { isWarmupRow, isSideSet, isRestPauseSet } from '../workout-model.ts'
import { backoffAt } from '../backoff.ts'
import { isShort, judgedRows, leavesNoTrace, saysNothing } from '../cut-sets.ts'
import { overTarget, rpeOf, rpeTargetOf } from '../effort-target.ts'
import type { Entry, ExCfg, SetRow, Workout } from '../model.ts'
import type { Maybe, PastSession, Planned, ProgressionRule, ProgState, SessionRead } from './types.ts'

type Cfg = ExCfg
/**
 * What a routine's exercise asks for — its sets and reps (the range, under double progression;
 * the seconds, for a hold) — as stamped on every entry a session builds (`entry.planned`, issue
 * #275). A prescription moves the session's `target`; this keeps what the routine said, which
 * is the only way the next session can tell a plan that was edited from one that progressed.
 * The weight never starts one on its own — history decides it — but once the sets or reps were
 * edited, a weight edited with them is the one the new plan opens at (nextPrescription).
 */
export function plannedOf(cfg: Maybe<Cfg>): Planned {
  const c: Cfg = cfg ?? {}
  const mode = modeOf(c)
  const out: Planned = { sets: Math.max(1, c.sets || 1) }
  if (mode === 'reps' && c.reps && c.reps > 0) out.reps = c.reps
  if (mode === 'reps' && c.repsMin && c.repsMin > 0) out.repsMin = c.repsMin
  if (mode === 'time' && c.sec && c.sec > 0) out.sec = c.sec
  // A carry or a sled is planned by its distance: without it the workout's plan line fell back to
  // "2 × 20 m" for a routine asking for 40 (QA 1.4.5).
  if (mode === 'distance' && c.m && c.m > 0) out.m = c.m
  // Triple progression's set ceiling is part of the plan: raising it changes where a cycle ends.
  if (mode === 'reps' && c.setsMax && c.setsMax > 0) out.setsMax = c.setsMax
  if (c.weight != null) out.weight = c.weight
  return out
}
// Work with no load to enter climbs in reps, then sets, when it is logged at 0: a bodyweight
// exercise, or one whose equipment is not a load of its own — an ab wheel, a stability ball, a
// bosu (isLoadedEq). Only a loaded implement logged at 0 is a weight nobody typed in. An
// assistance machine at 0 is the one exception on a stack: no help left is where its own
// progression leads (issue #232), and from there the work is a plain pull-up or dip.
export const climbsReps = (cfg: Cfg): boolean => isBw(cfg) || !isLoadedEq(cfg.id) || isAssisted(cfg)

const PLAN_KEYS = ['sets', 'reps', 'repsMin', 'sec', 'm', 'setsMax']
// A carry's distance joined the plan in 1.4.5: a session stamped before that has no `m`, and is not
// a changed plan for lacking it.
// Double and steady progression judge the reps reached at a weight, every set against the same
// range (steady: every set together, against one aim that climbs). Neither reads the number of
// sets: a set more or less leaves where the range stands where it was, so under these two a change
// of sets alone is no change of plan (#1530, from @Brandon168's #1533). Every other policy counts
// them: linear and Greyskull grade the whole session against its rows, triple progression moves
// its own set count.
const samePlan = (a: Record<string, unknown>, b: Record<string, unknown>, rule?: ProgressionRule): boolean =>
  PLAN_KEYS.every(
    k =>
      (k === 'm' && (a.m == null || b.m == null)) ||
      (k === 'sets' && rule?.ignoresSets === true) ||
      (a[k] ?? null) === (b[k] ?? null)
  )
/** Did the routine's sets or reps change since the session that stamped `planned`? Under a `rule` that ignores sets, a change of sets alone is not one. */
export function isNewPlan(planned: Maybe<Record<string, unknown>>, cfg: Maybe<Cfg>, rule?: ProgressionRule): boolean {
  return !!planned && !samePlan(planned, plannedOf(cfg), rule)
}

// The load the session is judged by. On an assistance machine less is harder, so the set that
// counts is the one with the least help — and a 0 there means "no load logged", not "best ever"
// (issue #232).
function loadOf(entry: Maybe<Pick<Entry, 'id'>>, sets: readonly SetRow[]): number {
  const done = sets.filter(s => s.done).map(s => s.w || 0)
  if (!isAssisted(entry?.id ? { id: entry.id } : entry)) return Math.max(0, ...done)
  const loaded = done.filter(w => w > 0)
  return loaded.length ? Math.min(...loaded) : 0
}

type Logged = Pick<Entry, 'id' | 'sets' | 'target' | 'cut'>

const highest = (v: readonly number[]): number => Math.max(0, ...v)
const lowest = (v: readonly number[]): number => (v.length ? Math.min(...v) : 0)

/**
 * Reduce one finished workout entry to what a policy needs to judge it.
 *
 * Workouts only started recording their prescription in v1.2.2, so most existing history has
 * no `target` at all. Judging those against nothing would score every past session as a miss,
 * and then greet a long-standing user with "missed reps 11 sessions running, deload". So an
 * entry without its own target is judged against `fallback`, the exercise's current plan,
 * which is exactly what the app's old weight hint compared against.
 */
export function readSession(entry: Maybe<Logged>, fallback?: Maybe<Cfg>): SessionRead {
  const target: Cfg = entry?.target ?? fallback ?? {}
  const mode = modeOf({ ...target, id: entry?.id || undefined })
  // Warm-up rows are prep, not the session: one filtered read beats guarding every consumer
  // below (an undone warm-up otherwise poisons `ok` forever and its reps drag `low`/`count`).
  // Back-off sets after the top ones (effort-target.ts) are extra work: the top sets decide.
  const logged = judgedRows(entry?.sets)
  if (mode === 'time') return { mode, target, ...readHolds(entry, target, logged) }
  if (mode === 'reps' && entry?.target && target.intensifier?.type === 'restpause')
    return { mode, target, ...readRestPause(entry, target, logged) }
  return { mode, target, ...readReps(entry, target, logged, mode === 'reps') }
}

type Read = Omit<SessionRead, 'mode' | 'target'>

/**
 * The sets that decide what happens next, and whether there were as many as planned.
 *
 * Only the sets the plan asked for decide (issue #233). A set added on top is extra work, and it
 * used to be read as part of the prescription: one heavier bonus set raised the weight for next
 * time, and a hard one taken short of the target reps reported the whole session as missed. Extra
 * sets still count everywhere else (volume, PRs, history), they just do not move the plan. The
 * plan's own sets are the ones it laid out first, so the read stops at that many; a session with
 * fewer than planned is short either way (`enough`).
 * Only a plan the session itself carried may decide where that line falls. The target falls back to
 * the exercise's CURRENT config (sessionsFor hands it in), and a Hevy or CSV import, or anything
 * logged before v1.2.2, has no target of its own: slicing those to today's set count reads the
 * working weight off the warm-up end of a session nobody planned that way, and the next
 * prescription then starts again from there.
 *
 * Sets cut for time (`entry.cut`, cut-sets.ts) are not asked for: the ones done are judged by themselves,
 * and `cut` says how many rows are not there for it. A row still there and never ticked is one of them
 * only as far as the count goes (a per-side set cut with one side done); beyond it, it is a miss as ever.
 */
interface PlannedSets {
  sets: SetRow[]
  enough: boolean
  cut: number
}
function plannedSets(entry: Maybe<Logged>, logged: SetRow[], planned: number, rowsPerSet: number = 1): PlannedSets {
  const cut = Math.max(0, Number(entry?.cut) || 0) * rowsPerSet
  const rows = cut > 0 ? withoutCut(logged, cut - Math.max(0, planned - logged.length)) : logged
  const missing = Math.max(0, planned - rows.length)
  return {
    sets: entry?.target ? rows.slice(0, Math.max(1, planned)) : rows,
    enough: missing === 0,
    cut: missing <= cut ? missing : 0
  }
}

// The rows without the last `n` that were never ticked.
function withoutCut(rows: SetRow[], n: number): SetRow[] {
  const open = rows.filter(s => !s.done)
  const off = new Set(n > 0 ? open.slice(-n) : [])
  return rows.filter(s => !off.has(s))
}

/** What a session with rows cut says besides its numbers; nothing for every other one. */
const cutRead = (cut: number, metAims: boolean): Pick<SessionRead, 'cut' | 'neutral'> =>
  cut > 0 ? { cut, ...(metAims ? { neutral: true as const } : {}) } : {}

function readHolds(entry: Maybe<Logged>, target: Cfg, logged: SetRow[]): Read {
  // A timed per-side hold doubles its row count (buildWorkSets: one set on the plan becomes an
  // L row and an R row). `target.sets` is still the plan's pre-doubling number, so it has to
  // double here too, or the read stops after the first side's rows and the other side's holds
  // never reach `ok`/`held`/`best`.
  const perSet = isPerSide(target) ? 2 : 1
  const { sets, enough, cut } = plannedSets(entry, logged, (target.sets || logged.length) * perSet, perSet)
  const goal = target.sec || 0
  const held = sets.map(s => (s.done ? s.sec || 0 : 0))
  return {
    goal,
    held,
    weight: loadOf(entry, sets),
    best: highest(held),
    ok: goal > 0 && enough && held.length > 0 && held.every(h => h >= goal),
    ...cutRead(
      cut,
      held.every(h => h >= goal)
    )
  }
}

const burstReps = (s: SetRow): number =>
  (isSideSet(s) ? [s.sides.L, s.sides.R] : [s]).reduce(
    (n, x) => n + (Array.isArray(x?.clusters) ? x.clusters.reduce((m, c) => m + (Number(c?.r) || 0), 0) : 0),
    0
  )

// Rest-pause (#1252) is one work row however many sets the plan names: its activation set
// and its bursts. It used to be held to `sets` rows of `reps` and could never be done, so a
// planned rest-pause never moved. The row is done when it is ticked at the reps it asks for.
function readRestPause(entry: Logged, target: Cfg, logged: SetRow[]): Read {
  // `reps` is the activation set as done (what the bursts leave over), so a policy that climbs
  // reps climbs that one, not the total; an older row without one is its bursts alone.
  const rows = logged.filter(isRestPauseSet).slice(0, 1)
  const first = rows[0]
  const act = first ? first.act === true || first.sides?.L?.act === true : true
  const asked = restPauseGoal(target, first ?? { act: true })
  const reps = rows.map(s => (s.done ? Math.max(0, (s.r || 0) - (act ? burstReps(s) : 0)) : 0))
  return {
    goal: act ? Math.max(1, Math.round(Number(target.reps)) || 1) : asked,
    reps,
    weight: loadOf(entry, rows),
    count: reps.length,
    low: lowest(reps),
    amrap: reps.at(-1) ?? 0,
    ok: first?.done === true && (first.r || 0) >= asked
  }
}

// Triple progression asks each set for its own reps (`target.rowReps`, issue #179): the base
// sets climb together and an added set climbs on its own, so "12, 12, 12, 9" is one session's
// plan. Only a session built with them carries it; every other one is held to one number.
const rowGoalsOf = (entry: Maybe<Logged>, target: Cfg): number[] | null =>
  entry?.target && Array.isArray(target.rowReps) && target.rowReps.length
    ? target.rowReps.map(r => Math.max(0, r || 0))
    : null

// Back-off sets (backoff.ts): each planned set after the first is held to its own weight,
// stepped down from the top set as logged. Taking a back-off set lighter to get its reps is
// not the sequence done, so it reads like a set short of its reps. Only a session that was
// built with back-off sets carries the step; every other session asks nothing here.
// With sets cut, a row may be any of the ones it could have been, so it is held to the lightest of them.
function heavyEnough(
  entry: Maybe<Logged>,
  sets: readonly SetRow[],
  eased: boolean,
  cut: number
): (s: SetRow, k: number) => boolean {
  const step = entry?.target ? Number(entry.target.backoffStep) || 0 : 0
  const top = step > 0 && sets[0] && !eased ? Number(sets[0].w) || 0 : 0
  return (s, k) => !(top > 0) || k === 0 || (Number(s.w) || 0) >= backoffAt(top, k + cut, step) - 0.05
}

function readReps(entry: Maybe<Logged>, target: Cfg, logged: SetRow[], byReps: boolean): Read {
  const rowGoals = byReps ? rowGoalsOf(entry, target) : null
  const planned = rowGoals ? rowGoals.length : target.sets || logged.length
  const { sets, enough, cut } = plannedSets(entry, logged, planned)
  const goal = rowGoals ? Math.max(...rowGoals) : target.reps || 0
  // The first rated set says how hard the weight was: it is the fresh one. A set meant to go to
  // failure says nothing about that.
  const rpe = rpeOf(sets.find(s => s.done && !s.failure && rpeOf(s) != null))
  // Sets taken lighter because the first one felt too hard (effort-target.ts) did what they were asked.
  const heavy = heavyEnough(entry, sets, overTarget(rpe, rpeTargetOf(entry?.target)), cut)
  const reps = sets.map((s, k) => (s.done && heavy(s, k) ? s.r || 0 : 0))
  // Which set was cut is not kept, so a row answers for the lowest aim it could have had.
  const aim = (k: number): number => (rowGoals ? Math.min(...rowGoals.slice(k, k + cut + 1)) : goal)
  return {
    goal,
    reps,
    weight: loadOf(entry, sets),
    count: reps.length, // the dimension bodyweight work grows (#33)
    low: lowest(reps),
    amrap: reps.at(-1) ?? 0, // Greyskull's final set
    ok: goal > 0 && enough && reps.length > 0 && reps.every((r, k) => r >= (rowGoals?.[k] ?? goal)),
    ...(rpe != null ? { rpe } : {}),
    ...cutRead(
      cut,
      reps.every((r, k) => r >= aim(k))
    )
  }
}

/**
 * A session of a workout done short on time (short-session.ts). An exercise done in full, one top set planned and one
 * done, is judged as usual. Anything else is neutral, a set that fell short included, and stands for what
 * it asked: neither the reps of one fresh set nor a weight changed on the day move the next target.
 */
function readShort(w: Workout, entry: Entry, read: SessionRead): SessionRead {
  if (!isShort(w) || (read.ok && !saysNothing(w, entry))) return read
  const { target, goal } = read
  const asked = target.weight ?? 0
  return {
    ...read,
    ok: false,
    neutral: true,
    short: true,
    weight: asked > 0 ? asked : read.weight,
    ...(read.reps ? { reps: read.reps.map(() => goal), low: goal, amrap: goal } : {}),
    ...(read.held ? { held: read.held.map(() => goal), best: goal } : {})
  }
}

/**
 * Every past session for one exercise, oldest first. `fallback` — see readSession.
 *
 * With a routine id, the sessions that routine trained (issue #216): a heavy day and a light day
 * of the same lift each progress on their own line, and a combined day that holds the lift twice
 * is read by the entry that belongs to the routine, not by whichever comes first. A routine with
 * no session of its own reads the exercise's whole history instead, so a new or copied routine
 * continues from where you are. Each session carries the routine it came from (`rid`) and the
 * plan it was built from (`planned`), so the caller can tell a borrowed or outdated baseline.
 * "Last time means → Any workout" (#770) reads the whole history as one line, routine or not.
 */
export function sessionsFor(S: ProgState, exId: string, fallback?: Maybe<Cfg>, rid?: string | null): PastSession[] {
  if (rid && !lastAcrossRoutines(S)) {
    const own = sessionsIn(S, exId, fallback, rid)
    if (own.length) return own
  }
  return sessionsIn(S, exId, fallback, null)
}

function sessionsIn(S: ProgState, exId: string, fallback: Maybe<Cfg>, rid: string | null | undefined): PastSession[] {
  const out: PastSession[] = []
  ;(S.workouts ?? []).forEach(w => {
    const entry = (w.entries ?? []).find(e => e?.id === exId && (!rid || entryRoutineId(w, e) === rid))
    if (!entry) return
    // A session that does not count for this exercise cannot become the baseline for its next
    // prescription. Exclusion is per-entry now (ENG-11): a legacy whole-workout
    // `excludeFromProgression` flag still excludes every entry; a merged rehab block excludes
    // only its own. `noProg` is frozen onto the entry at build time, so later routine edits
    // never rewrite it. This is the only progression-exclusion path in the file.
    if (entryExcluded(w, entry)) return
    // Made easier for the day (easy-session.ts): the next target is the one there was.
    if (leavesNoTrace(w, entry)) return
    if (!entry.sets.some(s => s.done && !isWarmupRow(s))) return
    const slot = entryRoutineId(w, entry)
    out.push({
      d: w.d,
      ...(slot ? { rid: slot } : {}),
      ...(entry.planned ? { planned: entry.planned } : {}),
      ...readShort(w, entry, readSession(entry, fallback))
    })
  })
  return out
}

/** The lowest reps of each earlier session in a row at the same weight as session `i`, as `read` sees them. */
export function runBefore(
  sessions: readonly SessionRead[],
  i: number,
  read: (s: SessionRead) => number,
  alike: (s: SessionRead) => boolean = () => true
): number[] {
  const run: number[] = []
  for (let j = i - 1; j >= 0; j--) {
    const s = sessions[j]
    if (!s || s.weight !== sessions[i]?.weight || !alike(s)) break
    run.push(read(s))
  }
  return run
}

/**
 * How many sessions in a row ended in a miss, counting back from the most recent. Besides a hit,
 * three things end the streak:
 *   - A change of weight (per pr !93): a deload should reflect the failures at the weight that
 *     earned it, not the lighter weight that follows.
 *   - An edit of the plan (issue #275): misses against the old sets and reps say nothing about the
 *     new ones. Only sessions that both carry their plan can show one.
 *   - What the rule counts as progress all the same (`progressed`).
 * A session with sets cut and the rest done is not there at all: it neither adds a miss nor ends the streak.
 */
export function countStalls(log: readonly (SessionRead & { planned?: Planned })[], rule?: ProgressionRule): number {
  const sessions = log.filter(s => !s.neutral)
  let n = 0
  for (let i = sessions.length - 1; i >= 0; i--) {
    const cur = sessions[i]
    if (!cur) continue
    const after = sessions[i + 1]
    if (cur.ok) break
    if (after && cur.weight !== after.weight) break
    if (after && cur.planned && after.planned && !samePlan(cur.planned, after.planned, rule)) break
    if (rule?.progressed?.(sessions, i)) break
    n++
  }
  return n
}
