/* What the server's reminders read of the owner's profile: the day planned, the nudge and the user's
   clock. The rules themselves are the app's own (src/packages/core queue.ts, nudge.ts,
   checkin-reminder.ts, time.ts), so a push from here and a notification the phone schedules agree.
   Kept out of server.ts so it can be tested without booting the server.

   The server runs in UTC (#92): each user's "today" and a reminder's time are worked out in the IANA
   zone the phone stamps on the profile (`S.tz`, the app's store/useStore.ts restampTz). In Halifax
   the UTC date is already tomorrow from 20:00. */
import type { State } from '@forklift/core/model'
import { effectiveRoutineId } from '@forklift/core/history'
import { nudgeFor } from '@forklift/core/nudge'
import { clockOf, dayOf, instantAt, isClock, isInstant } from '@forklift/core/time'
import type { Profile } from './profile.ts'

/** Is `tz` a zone this runtime knows ("America/Halifax")? */
export function isZone(tz: unknown): tz is string {
  if (typeof tz !== 'string' || !tz || tz.length > 64) return false
  try {
    return !!new Intl.DateTimeFormat('en', { timeZone: tz })
  } catch {
    return false
  }
}

const tzOf = (v: unknown): unknown => (v && typeof v === 'object' && 'tz' in v ? v.tz : undefined)

/** The profile's zone: the one the phone stamps on every load, else a reminder's own, else null. */
export function zoneOf(S: Pick<Profile, 'tz' | 'reminder' | 'checkinReminder'> | null | undefined): string | null {
  for (const tz of [S?.tz, tzOf(S?.reminder), tzOf(S?.checkinReminder)]) if (isZone(tz)) return tz
  return null
}

/** Now on the clock of a zone zoneOf returned. */
export interface Now {
  date: string
  hhmm: string
  ms: number
  tz: string
}
export const nowIn = (tz: string, ms: number = Date.now()): Now => ({
  date: dayOf(ms, tz),
  hhmm: clockOf(ms, tz),
  ms,
  tz
})

/**
 * Minutes since a reminder's time on the user's clock; negative before it, NaN for a time that does
 * not parse. Same-day only: a 23:55 reminder is not owed at 00:05 the next day. Counted between
 * instants, not clock faces: on the night the clock springs forward a 02:30 reminder is due at
 * 03:30, as on the phone (#92).
 */
export const minutesLate = (time: string | undefined, now: Now): number =>
  time && isClock(time) ? Math.floor((now.ms - instantAt(now.date, time, now.tz)) / 60000) : NaN

// The shared rules expect the app's profile, checked when the app loaded it; here it comes from the
// records as they are, where a record without data is a null in its list. And a queue without a
// start day starts on the day it was applied where the user is, not in the server's zone.
export function readable(S: Profile): State {
  const list = (v: unknown): unknown[] => (Array.isArray(v) ? v.filter(x => x && typeof x === 'object') : [])
  const q = S.queue
  const since = q?.since
  const queue =
    q && typeof q.startsOn !== 'string' && isInstant(since) && since > 0
      ? { ...q, startsOn: dayOf(since, zoneOf(S) ?? 'UTC') }
      : q
  return { ...S, workouts: list(S.workouts), routines: list(S.routines), queue } as State
}

/** The routine planned for `date`, the coach week included, asked on that day; null for a rest day. */
export const plannedRoutineId = (S: Profile, date: string): string | null => effectiveRoutineId(readable(S), date, date)

/** The routine to nudge about on `date`, or null (core nudge.ts nudgeFor has the rules). */
export const nudgeRoutineId = (S: Profile, date: string): string | null => nudgeFor(readable(S), date)?.[0] ?? null
