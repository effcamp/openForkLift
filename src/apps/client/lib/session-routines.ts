import { uid } from '@forklift/core/format'
import { modeOf, defaultConfig, isPerSide, entryRoutineId, setsFromRows } from '@forklift/core/history'
import { isSideSet, isWarmupRow, hasCompletedWork, modeForEntry, dropsOf } from '@forklift/core/workout-model'
import type { Entry, ExCfg, Intensifier, Routine, RoutineSlot, SetRow, State, Workout } from '@forklift/core/model'

type Maybe<T> = T | null | undefined
/** A session to copy from: a logged workout or the running one. */
type Session = {
  entries?: Maybe<Maybe<Entry>[]>
  name?: string
  routineIds?: Maybe<string[] | string>
  routineId?: Maybe<string>
}
type Side = 'L' | 'R'
const SIDES: readonly Side[] = ['L', 'R']

// A saved workout is evidence of what was logged, not a live routine. Copy only its flat
// exercise setup on this explicit action; finishing a workout never calls this helper.
const sessionEntries = (session: Maybe<Session>): Maybe<Entry>[] =>
  Array.isArray(session?.entries) ? session.entries : []

// An exercise in no superset has no name or rest of one either. A clock may be one exercise's own.
function alone(ex: { sg?: string; sgName?: unknown; sgRest?: unknown; sgCircuit?: unknown }): void {
  delete ex.sg
  if (ex.sgCircuit) return
  delete ex.sgName
  delete ex.sgRest
}

function groupIds<T extends { sg?: string }>(ex: readonly T[]): T[] {
  const next = ex.map(entry => ({ ...entry }))
  let i = 0
  const at = (k: number): T => next[k] as T
  while (i < next.length) {
    const raw = at(i).sg
    if (raw == null || raw === '') {
      alone(at(i))
      i++
      continue
    }
    const start = i
    while (i + 1 < next.length && at(i + 1).sg === raw) i++
    const end = i
    if (end === start) alone(at(start))
    else {
      const mapped = `sg-${uid()}`
      for (let j = start; j <= end; j++) at(j).sg = mapped
    }
    i++
  }
  return next
}

const scalarGroup = (value: unknown): string | null => {
  if (typeof value !== 'string' && typeof value !== 'number') return null
  const text = String(value)
  return text ? text : null
}

const finite = (value: unknown): number | null => (Number.isFinite(Number(value)) ? Number(value) : null)
const positive = (value: unknown): number | null => {
  const n = finite(value)
  return n != null && n > 0 ? n : null
}

// A flat per-side routine stores the total across both limbs. makeSideSet() then splits that
// total into two equal planned sides, so an odd/asymmetric logged total is rounded to the nearest
// representable even total. The copy keeps the target when only one limb was completed: a flat
// routine cannot encode partial completion or two different side prescriptions.
function perSideReps(row: SetRow, target: Maybe<ExCfg>): number | null {
  if (!isSideSet(row)) return positive(row?.r)
  const done = SIDES.filter(key => row.sides[key]?.done === true)
  const only = done.length === 1 ? done[0] : undefined
  if (only) return evenTotal(target?.reps) ?? evenTotal(row.sides[only]?.r)
  if (done.length < 2) return null
  return evenTotal(done.reduce((total, key) => total + (positive(row.sides[key]?.r) || 0), 0))
}

function evenTotal(value: unknown): number | null {
  const n = positive(value)
  return n == null ? null : Math.max(2, 2 * Math.round(n / 2))
}

function perSideWeight(row: SetRow): number | null {
  if (!isSideSet(row)) return finite(row?.w)
  const done = SIDES.filter(key => row.sides[key]?.done === true)
  const weights = done.map(key => finite(row.sides[key]?.w)).filter((value): value is number => value != null)
  return weights.length ? Math.max(...weights) : null
}

// The half of a per-side row that carries the drops (a unilateral drop-set is logged per limb),
// or the row itself.
const dropSource = (row: SetRow): SetRow =>
  isSideSet(row) ? ([row.sides.L, row.sides.R].find(s => dropsOf(s).length) ?? row) : row

// A drop-set that was logged but never planned: a freestyle session, or a history imported from
// another app, where every drop sits on its set and no target says so. The copy plans what the
// rows show, so the routine opens with the drops already there instead of a set to fix by hand
// in every exercise. Drops on the last work set become a last-set-only drop-set, drops on every
// set an every-set one; the count is the last set's, and the step is the average drop it took,
// on the 5 % grid the routine editor steps in. Drops that skip the last set fit neither, and
// nothing is planned.
function loggedDropset(done: readonly SetRow[]): Intensifier | null {
  const last = done.at(-1)
  if (!last) return null
  const src = dropSource(last)
  const drops = dropsOf(src)
  if (!drops.length) return null
  const chain = [src.w, ...drops.map(d => d.w)].map(Number)
  const steps = chain
    .slice(1)
    .map((w, i) => {
      const was = chain[i] ?? 0
      return was > 0 && w < was ? (1 - w / was) * 100 : null
    })
    .filter((p): p is number => p != null)
  // Float noise trimmed first: 100 down to 92.5 is 7.4999… and would round to 5, not 10.
  const avg = steps.length ? Math.round((steps.reduce((a, b) => a + b, 0) / steps.length) * 1e6) / 1e6 : null
  const pct = avg != null ? Math.min(90, Math.max(5, Math.round(avg / 5) * 5)) : 20
  const every = done.every(r => dropsOf(dropSource(r)).length)
  return { type: 'dropset', count: drops.length, pct, ...(every ? {} : { on: 'last' }) }
}

function copiedEntry(entry: Maybe<Entry>, source: Maybe<Routine>): RoutineSlot {
  const rows: SetRow[] = Array.isArray(entry?.sets) ? entry.sets : []
  // Back-off sets come with the target's own plan (core/effort-target.ts); the top sets are the copy.
  const all = rows.filter(row => !isWarmupRow(row))
  const tops = all.filter(row => !row.backoff)
  const work = tops.length ? tops : all
  // A saved entry can retain planned rows after an early finish. Match history.ts lastEntryFor:
  // only a fully completed work row may seed the copied target. A partially checked per-side row
  // is still retained by buildCompletedWorkout, but its two-limb state cannot fit a flat routine.
  const done = work.filter(candidate => candidate?.done === true)
  const hasTarget = !!entry?.target && typeof entry.target === 'object'
  const target: ExCfg = hasTarget && entry.target ? structuredClone(entry.target) : {}
  // Copy the mode that was logged, even if the catalogue's default has since changed (#678).
  const defaults = defaultConfig(entry?.id as string, modeForEntry(entry, modeOf({ ...target, id: entry?.id })))
  const cfg: RoutineSlot = {
    ...defaults,
    ...target,
    id: entry?.id as string,
    sets: Math.max(1, setsFromRows({ ...defaults, ...target }, work.length) || 1),
    warmupSets: rows.filter(isWarmupRow).length
  }
  const mode = modeOf(cfg)
  // An entry with no saved setup at all (an imported history) can only say it was per side
  // through its rows. Every done work set logged per side makes the copy per side, the way
  // lastLoggedShape starts an exercise picked from the library. With a setup, its flag decides:
  // a lift switched off per side is stored without it and must not get it back (#736).
  if (!hasTarget && mode === 'reps' && done.length && done.every(isSideSet)) cfg.side = true
  if (!easedFromPlan(cfg, mode, entry, target)) fromLastRow(cfg, mode, done, entry)
  fromPlan(cfg, mode, entry)
  finishCopy(cfg, entry, source)
  return cfg
}

function finishCopy(cfg: RoutineSlot, entry: Maybe<Entry>, source: Maybe<Routine>): void {
  // A rule set on the source routine rather than on the exercise decides how the plan is read:
  // a range is a double-progression aim there and a flat target under the default. A copy
  // without it would open 3 × 8–12 at 12. Each exercise keeps its own routine's rule, since a
  // combined session can hold routines that progress differently.
  if (!cfg.prog && typeof source?.prog === 'string' && source.prog) cfg.prog = source.prog

  // The superset it was done in, which is the entry's own: the one on the target is what was planned, and
  // may have been split up during the workout (#568). The history shows supersets by the entry too.
  const sg = scalarGroup(entry?.sg)
  if (sg) cfg.sg = sg
  else delete cfg.sg
  // What a session stamps on its entries describes that session, not a plan. None of it belongs
  // in a routine: a copied `planned` or `rid` would tell the next session it had been built from
  // another plan or another routine.
  for (const key of SESSION_ONLY) Reflect.deleteProperty(cfg, key)
}

// An exercise made easier for the day (core/easy-session.ts) was lighter than its plan on purpose, and may miss its top
// set. The routine gets what was planned: the sets, reps and weight the session started from.
function easedFromPlan(cfg: RoutineSlot, mode: string, entry: Maybe<Entry>, target: ExCfg): boolean {
  if (entry?.easy !== true || mode !== 'reps' || positive(target.reps) == null) return false
  cfg.sets = positive(target.sets) ?? cfg.sets
  return true
}

// The copy's target from the last done work set: its hold, its cardio, or its reps and weight
// (and a drop-set logged on them).
function fromLastRow(cfg: RoutineSlot, mode: string, done: SetRow[], entry: Maybe<Entry>): void {
  const row = done.at(-1) || null
  if (mode === 'time' && row) Object.assign(cfg, { sec: row.sec ?? cfg.sec, weight: row.w ?? cfg.weight ?? 0 })
  else if (mode === 'cardio' && row) Object.assign(cfg, { min: row.min ?? cfg.min, speed: row.speed ?? cfg.speed })
  else if (mode === 'reps') fromLastReps(cfg, row, done, entry)
}

function fromLastReps(cfg: RoutineSlot, row: SetRow | null, done: SetRow[], entry: Maybe<Entry>): void {
  // A planned session's intensifier comes with its target; the plan owns it (see fromPlan).
  if (!cfg.intensifier && !entry?.planned) {
    const drop = loggedDropset(done)
    if (drop) cfg.intensifier = drop
  }
  const reps = row && isPerSide(cfg) ? perSideReps(row, cfg) : positive(row?.r)
  if (reps != null) cfg.reps = reps
  if (row) {
    const weight = perSideWeight(row)
    if (weight != null) cfg.weight = weight
  }
  if (isPerSide(cfg) && row == null) cfg.reps = evenTotal(cfg.reps) ?? cfg.reps
}

// A planned entry says what its routine asked for (`planned`, session-start.ts), and the plan
// owns a planned session's sets and reps. Today's target is the prescription and the rows are
// what was done with it: a double-progression aim inside the range, a set the bodyweight
// ceiling added, a bonus set, or reps carried over from last time. Copied as the new plan,
// each of those reads as an edited plan on the copy's first session (nextPrescription):
// "Plan changed", a range narrowed to the reps of one day, the climb started again. The copy
// takes the plan's sets and reps instead, so it continues from where the source routine
// stands. The weight is still the one lifted — history decides it either way.
function fromPlan(cfg: RoutineSlot, mode: string, entry: Maybe<Entry>): void {
  const planned = entry?.planned && typeof entry.planned === 'object' ? entry.planned : null
  if (!planned) return
  cfg.sets = Math.max(1, positive(planned.sets) || 1)
  if (mode === 'reps' && positive(planned.reps) != null) {
    cfg.reps = planned.reps
    // A plan with no range has no bottom to keep, whatever the target carried.
    if (positive(planned.repsMin) != null) cfg.repsMin = planned.repsMin
    else delete cfg.repsMin
  }
  if (mode === 'time' && positive(planned.sec) != null) cfg.sec = planned.sec
  if (mode === 'distance' && positive(planned.m) != null) cfg.m = planned.m
}

// `rowReps` is one session's per-set aim under triple progression (progression.ts), not a plan.
const SESSION_ONLY = ['planned', 'plan', 'carried', 'rid', 'noProg', 'muscleSnapshot', 'rowReps']

// `routines` are the ones the session was built from, when they still exist: the rule each copied
// exercise is read under comes from there (see copiedEntry).
export function routineFromSession(
  session: Maybe<Session>,
  name: unknown = session?.name,
  routines: Maybe<Maybe<Routine>[]> = []
): Routine {
  const byId = new Map(
    (Array.isArray(routines) ? routines : []).filter((r): r is Routine => r?.id != null).map(r => [r.id, r])
  )
  const sourceOf = (entry: Entry) => {
    const rid = entryRoutineId(session, entry)
    return rid == null ? undefined : byId.get(rid)
  }
  const ex = groupIds(
    sessionEntries(session)
      .filter((entry): entry is Entry => !!entry?.sets?.length)
      .map(entry => copiedEntry(entry, sourceOf(entry)))
  )
  if (!ex.length) throw new Error('no exercises')
  return { id: uid(), name: String(name || 'Workout').trim() || 'Workout', ex }
}

export function saveSessionAsRoutine(state: Pick<State, 'routines'>, session: Maybe<Session>, name?: unknown): string {
  const routine = routineFromSession(session, name, state.routines)
  state.routines.push(routine)
  return routine.id
}

// An exercise added in the middle of a routine's session (#592) is stamped `addedInSession` by
// the workout screen's Add exercise. Finishing offers to keep it in that routine for next time,
// once, on the summary; nothing is written unless that offer is taken (addToRoutine).
// One group per routine (a combined day can add to two), only exercises the routine does not
// have yet and that had a completed set: a skipped one was not part of the workout. A swap keeps
// its slot and is not an addition.
export function routineAdditions(
  active: Maybe<Session>,
  routines: Maybe<Maybe<Routine>[]> = []
): { routineId: string; name: string; ex: RoutineSlot[] }[] {
  const groups = new Map<string, { routine: Routine; entries: Entry[] }>()
  for (const entry of sessionEntries(active)) {
    if (!entry || entry.addedInSession !== true || !entry.rid || !(entry.sets || []).some(hasCompletedWork)) continue
    const routine = (Array.isArray(routines) ? routines : []).find(r => r?.id === entry.rid)
    if (!routine || !Array.isArray(routine.ex) || routine.ex.some(x => x?.id === entry.id)) continue
    let group = groups.get(routine.id)
    if (!group) groups.set(routine.id, (group = { routine, entries: [] }))
    const list = group.entries
    if (!list.some(e => e.id === entry.id)) list.push(entry)
  }
  // The setup copied the way Save as routine copies it (copiedEntry): sets, reps and weight as
  // done today, never what only described today's session.
  return [...groups.values()].map(({ routine, entries }) => ({
    routineId: routine.id,
    name: routine.name,
    ex: groupIds(entries.map(e => withoutLostClock(copiedEntry(e, routine), e, sessionEntries(active), entries)))
  }))
}

// The clock of a superset is not one exercise's own: it stays behind with the others (#568).
function withoutLostClock(slot: RoutineSlot, entry: Entry, all: readonly Maybe<Entry>[], kept: readonly Entry[]) {
  const others = (list: readonly Maybe<Entry>[]) => list.some(e => e && e !== entry && e.sg === entry.sg)
  if (entry.sg && others(all) && !others(kept)) delete slot.sgCircuit
  return slot
}

/** Append those exercises to the routine (a store draft), skipping any it has by now. Returns how many. */
export function addToRoutine(routine: Maybe<Routine>, ex: unknown): number {
  if (!routine || !Array.isArray(routine.ex)) return 0
  const fresh = (Array.isArray(ex) ? (ex as Maybe<RoutineSlot>[]) : []).filter(
    (cfg): cfg is RoutineSlot => cfg?.id != null && !routine.ex.some(x => x?.id === cfg.id)
  )
  // groupIds again: a superset tag of the copies must not collide with one the routine has.
  routine.ex.push(...groupIds(fresh.map(cfg => structuredClone(cfg))))
  return fresh.length
}

// "Routine from a past workout" on Plan (idea by @alexgrandasoto, #1010): someone who imported
// years of training, or just trains without routines, starts from what they really did. The
// newest workout of each name, so a history of two hundred "Push day"s offers one, newest first.
// Only workouts with an exercise that has sets: those are the ones Save as routine can copy.
export function routineSources(
  workouts: Maybe<Maybe<Workout>[]>,
  limit: number = 40
): { w: Workout; exercises: number }[] {
  const list = (Array.isArray(workouts) ? workouts : [])
    .filter((w): w is Workout => !!w && sessionEntries(w).some(e => e?.id && Array.isArray(e.sets) && e.sets.length))
    .map((w, i) => ({ w, i, at: Number(w.start) || Date.parse(w.d || '') || 0 }))
    .sort((a, b) => b.at - a.at || b.i - a.i)
  const seen = new Set()
  const out: { w: Workout; exercises: number }[] = []
  for (const { w } of list) {
    const name = String(w.name || '').trim()
    const key = name ? 'n:' + name.toLowerCase() : 'd:' + (w.d || '') + ':' + (w.id || '')
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ w, exercises: sessionEntries(w).filter(e => e?.id && e.sets?.length).length })
    if (out.length >= limit) break
  }
  return out
}
