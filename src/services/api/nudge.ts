// Missed-workout nudge — the server half. Hand-copied (not imported) from
// src/apps/client/lib/nudge.ts, as queue.ts is from lib/queue.ts: see there for the three rules
// (WHEN 20:00, or 2 h after the reminder, until 21:30; WHICH day counts as missed; the back-off
// after 3 missed days in a row). Kept out of server.ts so it can be unit-tested without booting
// the server; the tick in server.ts adds what only it knows (the push subscription, a session
// on screen right now, the once-a-day mark in db.json).
import type { Profile, Routine, Workout } from './profile.ts'
import { effectiveRoutineId, queueLiveOn } from './queue.ts'

export const NUDGE_TONES = ['friendly', 'guilt', 'drill'] as const
export type NudgeTone = (typeof NUDGE_TONES)[number]
const isTone = (v: unknown): v is NudgeTone => (NUDGE_TONES as readonly unknown[]).includes(v)
export const NUDGE_MAX_MISSES = 3
export const NUDGE_LOOKBACK_DAYS = 14
const EVENING = 20 * 60,
  LATEST = 21 * 60 + 30,
  AFTER_REMINDER = 120

export const toneOf = (r: { tone?: unknown } | null | undefined): NudgeTone => (isTone(r?.tone) ? r.tone : 'friendly')

// String(v || '') as the JavaScript had it: a number or any other value is read as its text.
// oxlint-disable-next-line typescript/no-base-to-string -- profile data may hold any value
const text = (v: unknown): string => String(v || '')
const hhmmToMin = (v: unknown) => {
  const m = /^(\d{2}):(\d{2})$/.exec(text(v))
  return m ? Number(m[1]) * 60 + Number(m[2]) : NaN
}

/** Minutes after midnight the nudge is owed from, or null when that would be after 21:30. */
export function nudgeMinute(reminderTime: unknown): number | null {
  const r = hhmmToMin(reminderTime)
  const at = Math.max(EVENING, Number.isNaN(r) ? 0 : r + AFTER_REMINDER)
  return at > LATEST ? null : at
}

/** Is `hhmm` inside today's nudge window for a reminder set at `reminderTime`? */
export function nudgeWindowOpen(reminderTime: unknown, hhmm: string): boolean {
  const at = nudgeMinute(reminderTime)
  const now = hhmmToMin(hhmm)
  return at != null && now >= at && now <= LATEST
}

// Calendar arithmetic on ISO dates at UTC noon: no zone or DST edge can move the day.
const dayBefore = (iso: string) => new Date(Date.parse(iso + 'T12:00:00Z') - 86400000).toISOString().slice(0, 10)
// Only objects are kept, so each entry can be read as one (a null or a number is dropped).
const records = <T>(v: unknown): T[] => (Array.isArray(v) ? (v.filter(x => x && typeof x === 'object') as T[]) : [])
type Clean = Omit<Profile, 'workouts' | 'routines'> & { workouts: Workout[]; routines: Routine[] }
const logged = (S: Clean, iso: string) => S.workouts.some(w => w.d === iso)
// A day whose note has a quick pick (frontend lib/day-notes.ts: sick, travelling, rest, injured) is
// excused: never a missed day, never nudged or reminded about. A line of text alone is not.
const DAY_NOTE_TAGS: readonly unknown[] = ['sick', 'travel', 'rest', 'injured']
export function excusedOn(S: Profile | null | undefined, iso: string): boolean {
  const notes = S?.dayNotes
  const e: unknown = notes && typeof notes === 'object' ? (notes as Record<string, unknown>)[iso] : null
  if (!e || typeof e !== 'object' || Array.isArray(e)) return false
  return DAY_NOTE_TAGS.includes((e as { tag?: unknown }).tag)
}

function missed(S: Clean, iso: string): unknown {
  if (logged(S, iso) || excusedOn(S, iso)) return null
  const rid = effectiveRoutineId(S, iso)
  if (!rid) return null
  if (queueLiveOn(S, iso) && logged(S, dayBefore(iso))) return null
  return rid
}

/**
 * The routine id to nudge about on `iso`, or null: not a missed day, or 3 missed days in a row
 * already since the last workout (back-off). Workouts dated after `iso` are not looked at.
 */
export function nudgeFor(state: Profile | null | undefined, iso: string): unknown {
  const S: Clean = {
    ...state,
    workouts: records<Workout>(state?.workouts),
    routines: records<Routine>(state?.routines)
  }
  const rid = missed(S, iso)
  if (!rid) return null
  const last = S.workouts.reduce((m, w) => (typeof w.d === 'string' && w.d < iso && w.d > m ? w.d : m), '')
  let misses = 0
  let d = dayBefore(iso)
  for (let i = 0; i < NUDGE_LOOKBACK_DAYS && d > last; i++, d = dayBefore(d)) {
    if (missed(S, d) && ++misses >= NUDGE_MAX_MISSES) return null
  }
  return rid
}

/** The day's line index: by date, so a day keeps its line and consecutive days rotate. */
export const lineIndex = (iso: string, n: number): number => Math.floor(Date.parse(iso + 'T00:00:00Z') / 86400000) % n
