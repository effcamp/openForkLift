// Walks a watch noticed by itself (#594, docs/design/WALKS.md). Another app saves them to Health
// Connect as sessions, and adding every stroll would fill the log, so Home offers them one at a time:
// Add makes it an activity (lib/activities.ts), No is remembered, and neither is asked about again.
//
// What waits is a fact about this phone's Health Connect and stays in this phone's file
// (lib/health-sync.ts `walks`), read anew each time, so a walk the watch app changed or deleted
// follows by itself. The answer goes into the profile and syncs:
//
//   S.activities['hc…'] = { d, sport: 'walk', min, at, km?, kcal? … }   added
//                       = { at, end, no: true, _ts }                    refused, or added and removed
//                       = { at, end, no: false, _ts }                   the answer taken back: it waits again
//
// An answer without a `d` reads as nothing at all, in an app from before this too. It has the time and
// not only an id, because a watch app may write the same walk again under a new one, and two phones may
// each have their own: a walk at the time of one already answered is that one.
import type { State } from '@forklift/core/model'
import { DAY_MS, dayOf, isDay } from '@forklift/core/time'
import {
  isOwnRecord,
  readActivity,
  sameTime,
  spanOf,
  walkId,
  withActivity,
  type HealthRecord,
  type Span
} from './activities.ts'

/** A walk Health Connect has, as this phone keeps it until it is answered. */
export interface Walk {
  start: number
  end: number
  /** The day it started on, where it was walked. */
  d: string
  /** The app that saved it, whose own calories and distance belong to it. */
  origin: string
  title?: string
  km?: number
  kcal?: number
  kcalWithRest?: number
  /** When its numbers were last read (lib/health-sync.ts). */
  read?: number
}
/** What the watch measured of a walk (HealthConnectPlugin.java readWalk). */
export type WalkNumbers = Pick<Walk, 'km' | 'kcal' | 'kcalWithRest'>
type Profile = Partial<State>

// Under this it is the way to the shop.
export const WALK_MIN_MS = 10 * 60e3
// One nobody answers goes away after this long, and a first read greets nobody with a month of them.
export const WALK_WAIT_MS = 7 * DAY_MS

const spanOfWalk = (w: Walk): Span => ({ at: w.start, end: w.end })

/**
 * The walks among the store's workout records, newest first: ten minutes or more, over, not ForkLift's own,
 * from the last week. Two apps that saved the same one: the longer.
 */
export function walksFromHealth(records: unknown, now: number = Date.now()): Walk[] {
  const all: Walk[] = []
  for (const rec of Array.isArray(records) ? (records as ((HealthRecord & { d?: unknown }) | null)[]) : []) {
    if (rec?.sport !== 'walk' || isOwnRecord(rec)) continue
    const start = Number(rec.start),
      end = Number(rec.end)
    if (!(start > now - WALK_WAIT_MS) || !(end - start >= WALK_MIN_MS) || end > now) continue
    const title = typeof rec.title === 'string' ? rec.title.trim() : ''
    const d = typeof rec.d === 'string' && isDay(rec.d) ? rec.d : dayOf(start)
    all.push({ start, end, d, origin: typeof rec.origin === 'string' ? rec.origin : '', ...(title ? { title } : {}) })
  }
  const out: Walk[] = []
  for (const w of all.sort((a, b) => b.end - b.start - (a.end - a.start) || a.start - b.start))
    if (!out.some(x => sameTime(spanOfWalk(x), spanOfWalk(w)))) out.push(w)
  return out.sort((a, b) => b.start - a.start)
}

// Whether it has its answer, or its time is taken: by a walk that was refused, or by anything in the log.
function isAnswered(S: Profile, w: Walk): boolean {
  const map = (S.activities ?? {}) as Record<string, unknown>
  const own = walkId(w.start)
  for (const [id, raw] of Object.entries(map)) {
    const e = raw as { at?: unknown; end?: unknown; no?: unknown } | null
    if (e?.no === false) continue
    if (id === own) return true
    const span = e?.no === true ? { at: Number(e.at), end: Number(e.end) } : spanOf(readActivity(raw))
    if (span && sameTime(spanOfWalk(w), span)) return true
  }
  return false
}

// During a workout logged here, or the one that runs now. An old one that is open to edit or to fill in is not running.
function isInWorkout(S: Profile, w: Walk): boolean {
  const a = S.active
  const isRunning = a && !a.editingWorkoutId && !a.backfill && Number(a.start) > 0
  if (isRunning && sameTime(spanOfWalk(w), { at: Number(a.start), end: Infinity })) return true
  return (S.workouts ?? []).some(x => {
    const at = Number(x.start)
    return at > 0 && sameTime(spanOfWalk(w), { at, end: Number(x.end) || at })
  })
}

/** The walks of `walks` to ask about, newest first. */
export const waitingWalks = (S: Profile, walks: readonly Walk[] | undefined, now: number = Date.now()): Walk[] =>
  (walks ?? []).filter(w => w.start > now - WALK_WAIT_MS && !isAnswered(S, w) && !isInWorkout(S, w))

/** Puts a walk in the log. Mutates `s`. */
export function addWalk(s: Profile, w: Walk, now: number = Date.now()): void {
  const { start, end, origin: _o, read: _r, ...rest } = w
  const activity = { ...rest, sport: 'walk', min: Math.round((end - start) / 60e3), at: start, src: 'hc' }
  s.activities = withActivity(s.activities, walkId(start), activity, now)
}

const answer = (s: Profile, w: Walk, no: boolean, now: number): void => {
  s.activities = {
    ...(s.activities as Record<string, unknown> | undefined),
    [walkId(w.start)]: { at: w.start, end: w.end, no, _ts: now }
  }
}
/** Never offers it again, on any device. Mutates `s`. */
export const refuseWalk = (s: Profile, w: Walk, now: number = Date.now()): void => answer(s, w, true, now)
/** Takes an answer back, either one: the walk waits again. Mutates `s`. */
export const askAgain = (s: Profile, w: Walk, now: number = Date.now()): void => answer(s, w, false, now)
