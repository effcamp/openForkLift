// When a day set by hand for a routine of the loop is done (#586). The plan itself is `S.dayPlan[iso]`, as it always was.
//
// It is read from the log, never written down: nothing takes a plan away because something was trained, so it doesn't matter
// which device finished the workout, with which version, or who logged it. What the log can't tell is whether a workout came
// before the plan was made. "Again on Friday" is said after Tuesday's workout, and that one is not Friday's. So a plan of a
// routine of the loop comes with a note beside it:
//
//   S.planSince = { '<iso>:<routine id>': ms }   from when a workout on the routine can be the one of that day
//
// The note of a day that is done outlives its plan: set to something else afterwards, that day keeps the workout that did it,
// which would do the next planned day instead. One that was still to do goes with the plan.
//
// Every note is a record of its own, and an app from before leaves them alone. A plan without one was made by such an app:
// the older rule reads it (queue.ts pinState).
import { addDays, isDay, startOfDay } from './time.ts'
import { todayISO } from './format.ts'
import type { State, Workout } from './model.ts'

export type PlansState = Pick<State, 'dayPlan' | 'rotation' | 'planSince'> & { workouts?: State['workouts'] }
type Logged = Pick<Workout, 'd' | 'start' | 'routineIds' | 'routineId'> & Partial<Pick<Workout, 'id'>>

/** How many days after a workout the day may be that it was done for. */
const EARLY_DAYS = 6
/** How long the note of a day gone by is kept: until nothing around it can be asked about any more. */
const KEPT_DAYS = 14

const isOn = (w: Logged, id: string): boolean =>
  Array.isArray(w.routineIds) ? w.routineIds.includes(id) : w.routineId === id

const noteKey = (iso: string, id: string): string => `${iso}:${id}`
const dayOfNote = (key: string): string => key.slice(0, 10)

/** Whether `id` is a routine of the profile's own loop: a rest day of it is none. */
const inLoop = (S: PlansState, id: string): boolean =>
  id !== 'rest' && Array.isArray(S.rotation?.sequence) && S.rotation.sequence.includes(id)

/** From when a workout can be the one planned for `iso`, or null when nothing says so. */
export function plannedSince(S: PlansState, iso: string, id: string): number | null {
  const since = S.planSince?.[noteKey(iso, id)]
  return typeof since === 'number' && inLoop(S, id) ? since : null
}

/** Takes the notes of these plans away, `[iso, routine id]`. */
export function dropNotes(s: PlansState, plans: readonly (readonly [string, string])[]): void {
  const gone = new Set(plans.map(([iso, id]) => noteKey(iso, id)))
  const notes = Object.entries(s.planSince ?? {})
  const kept = notes.filter(([key]) => !gone.has(key))
  if (kept.length < notes.length) s.planSince = Object.fromEntries(kept)
}

/**
 * Sets a day by hand: a routine, 'rest', or undefined for nothing. For a routine of the loop it notes from when a workout
 * counts for it: from the start of today, since one may have been trained on another device already, but after the last
 * one that is known here.
 */
export function planDay(
  s: PlansState & Partial<Pick<State, 'active'>>,
  iso: string,
  v: string | undefined,
  today = todayISO()
): void {
  const { [iso]: was, ...rest } = s.dayPlan ?? {}
  if (was !== undefined && plannedSince(s, iso, was) != null && !donePlans(s, was).has(iso)) dropNotes(s, [[iso, was]])
  const done = v === undefined ? null : donePlans(s, v)
  s.dayPlan = v === undefined ? rest : { ...rest, [iso]: v }
  if (v === undefined || !inLoop(s, v)) return
  const logged = [...(s.workouts ?? []), ...(s.active ? [s.active] : [])].filter(w => isOn(w, v))
  const after = logged.reduce((a, w) => Math.max(a, (w.start ?? 0) + 1), 0)
  const notes: Record<string, number> = {}
  for (const [key, since] of Object.entries(s.planSince ?? {})) {
    const day = dayOfNote(key)
    if (day < addDays(today, -KEPT_DAYS)) continue
    // Its other days that are still to do were not done by what is logged by now, and stay so: a day that was done and is
    // planned again lets go of its workout, which would do the next one of them.
    if (key !== noteKey(day, v) || done?.has(day)) notes[key] = since
    // One whose plan is gone, as when another device's edit of the days won, is no day any more.
    else if (rest[day] === v) notes[key] = Math.max(since, after)
  }
  s.planSince = { ...notes, [noteKey(iso, v)]: Math.max(after, startOfDay(today)) }
}

/**
 * The days set for routine `id` that are done, each with the workout that did it: one on the day itself, or else one in the
 * days before it, since the plan was made. A workout does one day, its own or the nearest. A day that was done and then
 * set to something else is among them.
 */
export function donePlans(S: PlansState, id: string): Map<string, Logged> {
  const done = new Map<string, Logged>()
  const planned = Object.keys(S.dayPlan ?? {}).filter(iso => S.dayPlan?.[iso] === id)
  const noted = Object.keys(S.planSince ?? {})
    .map(dayOfNote)
    .filter(iso => plannedSince(S, iso, id) != null)
  const days = [...new Set([...planned, ...noted])]
    .map(iso => ({ iso, since: plannedSince(S, iso, id) ?? Infinity }))
    .sort((a, b) => (a.iso < b.iso ? -1 : 1))
  if (!days.length) return done
  const log: Logged[] = (S.workouts ?? []).filter(w => isOn(w, id) && isDay(w.d))
  for (const w of log.sort((a, b) => (a.start ?? 0) - (b.start ?? 0))) {
    const last = addDays(w.d, EARLY_DAYS)
    const open = days.filter(p => !done.has(p.iso))
    const day =
      open.find(p => p.iso === w.d) ?? open.find(p => p.iso > w.d && p.iso <= last && (w.start ?? 0) >= p.since)
    if (day) done.set(day.iso, w)
  }
  return done
}
