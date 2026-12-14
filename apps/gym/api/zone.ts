/* The user's clock, for a server that runs in UTC (#92). Each user's "today" and a reminder's time
   are worked out in the IANA zone the phone stamps on the profile (`S.tz`, frontend
   store/useStore.js restampTz), never in the server's own zone: in Halifax the UTC date is already
   tomorrow from 20:00.

   Plain Intl, no library: the move to Temporal comes later (#92). */

/** The fields of a profile that carry a zone. */
export interface ZonedProfile {
  tz?: unknown
  reminder?: unknown
  checkinReminder?: unknown
}

type Parts = Partial<Record<Intl.DateTimeFormatPartTypes, string>>

const formats = new Map<string, Intl.DateTimeFormat>()
function partsIn(ms: number, tz: string): Parts {
  let f = formats.get(tz)
  if (!f) {
    // hourCycle, not hour12: false, which some ICU builds answer with "24:05" just after midnight.
    f = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    })
    if (formats.size > 200) formats.clear()
    formats.set(tz, f)
  }
  const o: Parts = {}
  for (const p of f.formatToParts(new Date(ms))) o[p.type] = p.value
  return o
}

/** Is `tz` a zone this runtime knows ("America/Halifax")? */
export function isZone(tz: unknown): tz is string {
  if (typeof tz !== 'string' || !tz || tz.length > 64) return false
  try {
    const known = new Intl.DateTimeFormat('en', { timeZone: tz })
    return !!known
  } catch {
    return false
  }
}

const tzOf = (v: unknown): unknown => (v && typeof v === 'object' && 'tz' in v ? v.tz : undefined)

/** The profile's zone: the one the phone stamps on every load, else a reminder's own, else null. */
export function zoneOf(S: ZonedProfile | null | undefined): string | null {
  for (const tz of [S?.tz, tzOf(S?.reminder), tzOf(S?.checkinReminder)]) if (isZone(tz)) return tz
  return null
}

export interface WallClock {
  date: string
  hhmm: string
  weekday: number
}

/** The wall clock at `ms` in `tz`: { date: 'YYYY-MM-DD', hhmm: 'HH:MM', weekday: 0..6 }. Throws for
    a zone the runtime does not know. */
export function wallClock(ms: number, tz: string): WallClock {
  const p = partsIn(ms, tz)
  const date = `${p.year}-${p.month}-${p.day}`
  return { date, hhmm: `${p.hour}:${p.minute}`, weekday: new Date(date + 'T12:00:00Z').getUTCDay() }
}

// How far `tz` is ahead of UTC at `ms`, in ms.
const offsetAt = (ms: number, tz: string) => {
  const p = partsIn(ms, tz)
  return (
    Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second)) -
    Math.floor(ms / 1000) * 1000
  )
}
const DAY = 86400000

/** The instant (ms) the clock in `tz` shows `hhmm` on `date`. A time the clock skips when it
    springs forward comes as late as the gap is long (02:30 is 03:30), the way the phone's own
    alarm (lib/mobile.js, setHours) lands it; a time it shows twice when it falls back is the
    first of the two. NaN for a date or time that does not parse. */
export function instantAt(date: string | null | undefined, hhmm: string | null | undefined, tz: string): number {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date || ''),
    t = /^(\d{2}):(\d{2})$/.exec(hhmm || '')
  if (!d || !t) return NaN
  const guess = Date.UTC(Number(d[1]), Number(d[2]) - 1, Number(d[3]), Number(t[1]), Number(t[2]))
  // The zone's offset a day either side: a clock change between them is the only one near.
  const tries = [...new Set([offsetAt(guess - DAY, tz), offsetAt(guess + DAY, tz)])].map(o => guess - o)
  const shows = tries.filter(ms => {
    const w = wallClock(ms, tz)
    return w.date === date && w.hhmm === hhmm
  })
  return shows.length ? Math.min(...shows) : Math.max(...tries)
}
