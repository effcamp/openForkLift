// "Start with the exercises you didn't get to" (#985): a planned session that ended early leaves
// the rest of its routine for next time. Read back from the last saved workout and its routines,
// nothing stored but which offer was answered (S.leftoverSeen, the workout's key), so a phone and
// a laptop agree and an answered offer never comes back. A skipped lift is one of them; cardio never is: it
// closes a session rather than opening the next one.
// Off until switched on in Settings, Workout (#483): the next workout is simply the next routine.
//
//   leftoversOf(S, today)   { key, d, routines: [{ id, name }], ex: [{ rid, id }] } or null
//   leftoversBefore(S, today, ids)   the same, minus the routines `ids` (the session about to
//                           start) already holds: those exercises come with it anyway
//   leadEntries(S, lead)    the session entries for them, built like Start builds a routine's
import { buildCombinedEntries } from './session-merge.ts'
import { isEasy, isShort } from '@forklift/core/cut-sets'
import { canonicalExId } from '@forklift/core/exercises'
import { modeOf } from '@forklift/core/history'
import { daysBetween } from '@forklift/core/time'
import type { ISODate, State, Workout } from '@forklift/core/model'

/** The offer: the routines a session didn't finish, and their exercises it didn't get to. */
export interface Leftovers {
  /** The workout's key (`S.leftoverSeen` once the offer is answered). */
  key: string
  d: ISODate
  routines: { id: string; name: string }[]
  ex: { rid: string; id: string }[]
}
type Profile = Partial<State> | null | undefined

// An offer older than this is a different week's plan, not a session to finish.
export const LEFTOVER_DAYS = 7
const isISO = (d: unknown): d is string => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)
const keyOf = (w: Workout) => String(w.id ?? `${w.d}|${w.start}`)

/** The most recent saved workout, newest date first, then the later start. */
function lastWorkout(S: Profile, today: ISODate) {
  let best: Workout | null = null
  for (const w of Array.isArray(S?.workouts) ? S.workouts : []) {
    if (!w || !isISO(w.d) || w.d > today) continue
    if (!best || w.d > best.d || (w.d === best.d && (Number(w.start) || 0) > (Number(best.start) || 0))) best = w
  }
  return best
}

/** Whether what `w` left out may still be offered. */
function stillOpen(S: Profile, w: Workout, today: ISODate) {
  // A workout short on time or an easy one left out what it did, and that is that (#476, #549).
  return !isShort(w) && !isEasy(w) && daysBetween(w.d, today) <= LEFTOVER_DAYS && S?.leftoverSeen !== keyOf(w)
}

export function leftoversOf(S: Profile, today: ISODate): Leftovers | null {
  if (S?.offerUnfinished !== true) return null
  const w = lastWorkout(S, today)
  if (!w || !stillOpen(S, w, today)) return null
  const rids = [
    ...new Set(([] as (string | null | undefined)[]).concat(w.routineIds || [], w.routineId || []).filter(Boolean))
  ]
  // A session with nothing logged was ticked off as done (a day marked done, an import), not
  // cut short: there is nothing it "didn't get to".
  if (!rids.length || !(Array.isArray(w.entries) && w.entries.length)) return null
  const done = new Set((w.entries || []).map(e => canonicalExId(String(e?.id))))
  const routines: Leftovers['routines'] = [],
    ex: Leftovers['ex'] = []
  for (const rid of rids) {
    const r = (S?.routines || []).find(x => x && x.id === rid)
    if (!r) continue
    const left = (r.ex || []).filter(
      e => e && e.id != null && modeOf(e) !== 'cardio' && !done.has(canonicalExId(String(e.id)))
    )
    if (!left.length) continue
    routines.push({ id: r.id, name: r.name })
    for (const e of left) ex.push({ rid: r.id, id: String(e.id) })
  }
  return ex.length ? { key: keyOf(w), d: w.d, routines, ex } : null
}

export function leftoversBefore(S: Profile, today: ISODate, ids: string | readonly string[] | null = []) {
  const left = leftoversOf(S, today)
  if (!left) return null
  const skip = new Set(([] as string[]).concat(ids || []))
  const ex = left.ex.filter(x => !skip.has(x.rid))
  if (!ex.length) return null
  const keep = new Set(ex.map(x => x.rid))
  return { ...left, ex, routines: left.routines.filter(r => keep.has(r.id)) }
}

/** Session entries for the leftovers, in their routine's order, each with its routine's `rid`. */
export function leadEntries(S: State, lead: Pick<Leftovers, 'ex'> | null | undefined) {
  if (!lead?.ex?.length) return []
  const want = new Set(lead.ex.map(x => `${x.rid}|${x.id}`))
  const rids = [...new Set(lead.ex.map(x => x.rid))]
  return buildCombinedEntries(S, rids).entries.filter(e => want.has(`${e.rid}|${e.id}`))
}
