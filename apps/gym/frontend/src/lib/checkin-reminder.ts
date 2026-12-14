// Check-in reminders (gm-journal): "measure your waist every 14 days, a progress photo every 4
// weeks, in the morning". One reminder per thing you track, all of them bundled into one
// notification on a day where any is due, never one ping per tape measure.
//
//   S.checkinReminder = { on, time: 'HH:MM', tz, items: { '<key>': { every: <days>, since: 'YYYY-MM-DD' } } }
//
// A key is 'weight' (a weigh-in), 'photos' (a progress photo, on a workout or filed under a day),
// a measurement's key ('waist', 'other:<id>') or BP_KEY for blood pressure. An item is due once
// `every` days have gone by since you last logged it (or since the reminder was set, for something
// never logged yet); while it stays undone it comes back every few days rather than every day.
// Logging it resets the count, which is all "done" means here: there is nothing to tick off.
//
// Where it goes off: on the phones as local notifications, queued by lib/mobile.js syncReminder
// for the coming weeks and requeued after every save (so logging drops a queued one); in a browser
// signed in to a server, as a web push from the server's reminder tick, which needs the browser's
// push switch (Settings → Notifications). The server reads the same rule from api/checkin-reminder.js,
// a hand copy of dueKinds below (the api image has no frontend): change both together, the tests
// mirror each other (lib/checkin-reminder.test.js, api/test/checkin-reminder.test.js).
import { measurementValue, MEASUREMENT_FIELDS, BP_KEY, type MeasurementEntry } from './measurements.ts'
import { workoutMediaOf, normalizeMediaRef } from './media-refs.ts'
import { daysBetween } from './time.ts'
import { textOf } from './text.ts'
import type { ISODate } from '../types/model.ts'

export const DEFAULT_TIME = '07:30'
export const EVERY_CHOICES = [7, 14, 28]
export const DEFAULT_EVERY = 14
export const EVERY_MAX = 90
// How often an item that stays undone comes back after its day: at most this many days apart.
export const OVERDUE_EVERY = 3
export const CHECKIN_WINDOW_DAYS = 60
export const CHECKIN_ID_BASE = 4000

// The notification's words: the English source strings (translated in the locale packs, and copied
// for the server's web push into api/checkin-copy.js by api/scripts/build-checkin-copy.mjs).
export type DueKind = 'measure' | 'photos' | 'both'
/** One thing to check in on: every `every` days, counted from `since` when it was set up. */
export interface CheckinItem {
  every: number
  since?: ISODate
}
export interface CheckinReminder {
  on: boolean
  time: string
  tz?: string
  items: Record<string, CheckinItem>
}
type Translate = (s: string) => string
// What the reminder reads of the profile; stored data, so every field is checked.
type CheckinState =
  | {
      checkinReminder?: unknown
      bodyweight?: unknown
      dayPhotos?: unknown
      workouts?: unknown
      measurements?: unknown
      customMeasurements?: unknown
    }
  | null
  | undefined

export const CHECKIN_PUSH: Record<'title' | DueKind, string> = {
  title: 'Check-in time',
  measure: 'Your check-in is due. A few numbers, two minutes, then on with your day.',
  photos: 'Progress photo day. Same spot, same light, same proud face.',
  both: 'Check-in and progress photo are due. Five minutes, tops.'
}

const isMap = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const isISO = (v: unknown): v is ISODate => ISO.test(textOf(v || ''))
const ISO = /^\d{4}-\d{2}-\d{2}$/
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/

/** The settings as kept, with defaults: { on, time, tz?, items }. */
export function reminderOf(S: CheckinState): CheckinReminder {
  const r = isMap(S?.checkinReminder) ? S.checkinReminder : {}
  const items: Record<string, CheckinItem> = {}
  for (const [k, v] of Object.entries(isMap(r.items) ? r.items : {})) {
    const it = isMap(v) ? v : {}
    const every = Math.round(Number(it.every))
    if (!k || !(every >= 1)) continue
    items[k] = { every: Math.min(EVERY_MAX, every), ...(isISO(it.since) ? { since: it.since } : {}) }
  }
  return {
    on: r.on === true,
    time: typeof r.time === 'string' && TIME.test(r.time) ? r.time : DEFAULT_TIME,
    ...(typeof r.tz === 'string' && r.tz ? { tz: r.tz } : {}),
    items
  }
}

/** The last day `key` was logged on or before `iso`, or null. */
export function lastLogged(S: CheckinState, key: string, iso: ISODate = '9999-12-31'): ISODate | null {
  let last: ISODate | null = null
  const see = (d: unknown) => {
    if (isISO(d) && d <= iso && (!last || d > last)) last = d
  }
  if (key === 'weight') {
    for (const b of list(S?.bodyweight)) if (isMap(b) && Number(b.w) > 0) see(b.d)
  } else if (key === 'photos') {
    // Read straight from S.dayPhotos (lib/day-photos.js), a cleared entry has no `m`.
    for (const p of Object.values(isMap(S?.dayPhotos) ? S.dayPhotos : {}))
      if (isMap(p) && normalizeMediaRef(p.m)) see(p.d)
    for (const w of list(S?.workouts))
      if (workoutMediaOf(w, Infinity).some(m => m.kind === 'image')) see(isMap(w) ? w.d : undefined)
  } else {
    const k = key === BP_KEY ? 'bpSys' : key
    for (const e of list(S?.measurements)) if (isMap(e) && measurementValue(e as MeasurementEntry, k) != null) see(e.d)
  }
  return last
}

/** Whether one item is due on `iso`, given when it was last logged. */
export function itemDue(item: CheckinItem, last: ISODate | null, iso: ISODate): boolean {
  const anchor = last && (!item.since || last > item.since) ? last : item.since || last
  if (!anchor) return true
  const days = daysBetween(anchor, iso)
  if (days < item.every) return false
  return (days - item.every) % Math.min(item.every, OVERDUE_EVERY) === 0
}

/** The keys due on `iso` (none with the reminder off). */
export function dueKeys(S: CheckinState, iso: ISODate): string[] {
  const r = reminderOf(S)
  if (!r.on) return []
  return Object.entries(r.items)
    .filter(([k, item]) => itemDue(item, lastLogged(S, k, iso), iso))
    .map(([k]) => k)
}

/** What the day's one notification is about: 'measure', 'photos', 'both' or null. */
export function dueKind(keys: readonly string[]): DueKind | null {
  const photos = keys.includes('photos'),
    measure = keys.some(k => k !== 'photos')
  return photos && measure ? 'both' : photos ? 'photos' : measure ? 'measure' : null
}

/**
 * The local notifications for the coming CHECKIN_WINDOW_DAYS: one per day that has something due,
 * at the reminder's time, none for a time already gone today. `names(keys)` gives the line that
 * says what (the phone has the labels in the app's language). `t` translates.
 */
export interface CheckinNotification {
  id: number
  title: string
  body: string
  schedule: { at: Date; allowWhileIdle: boolean }
}
export function buildCheckinNotifications(
  S: CheckinState,
  {
    now = new Date(),
    t = s => s,
    names = null
  }: { now?: Date; t?: Translate; names?: ((keys: string[]) => string) | null } = {}
): CheckinNotification[] {
  const r = reminderOf(S)
  if (!r.on || !Object.keys(r.items).length) return []
  const [hour = 0, minute = 0] = r.time.split(':').map(Number)
  const base = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12)
  const out: CheckinNotification[] = []
  for (let offset = 0; offset < CHECKIN_WINDOW_DAYS; offset++) {
    const day = new Date(base)
    day.setDate(base.getDate() + offset)
    const iso = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`
    const keys = dueKeys(S, iso)
    const kind = dueKind(keys)
    if (!kind) continue
    const at = new Date(day)
    at.setHours(hour, minute, 0, 0)
    if (at <= now) continue
    const what = names ? names(keys) : ''
    out.push({
      id: CHECKIN_ID_BASE + offset,
      title: t(CHECKIN_PUSH.title),
      body: what ? t(CHECKIN_PUSH[kind]) + ' ' + what : t(CHECKIN_PUSH[kind]),
      schedule: { at, allowWhileIdle: true }
    })
  }
  return out
}

/** S.checkinReminder with `patch` merged in (items replaced whole when given). */
export function withReminder(S: CheckinState, patch: Partial<CheckinReminder>): CheckinReminder {
  const cur = reminderOf(S)
  return { ...cur, ...patch, items: patch.items ?? cur.items }
}

/** What a key reads as, in the app's language: 'Waist', 'Blood pressure', 'Progress photo'. */
export function checkinLabel(S: CheckinState, key: string, t: Translate = s => s): string | null {
  if (key === 'weight') return t('Body weight')
  if (key === 'photos') return t('Progress photo')
  if (key === BP_KEY) return t('Blood pressure')
  if (key.startsWith('other:')) {
    const c = list(S?.customMeasurements).find(c => isMap(c) && c.id === key.slice(6))
    return (isMap(c) && typeof c.name === 'string' && c.name) || null
  }
  const f = MEASUREMENT_FIELDS.find(x => x.key === key)
  return f ? t(f.label) : null
}

/** The line that says what is due: "Waist, Body weight, Progress photo." */
export function checkinNames(S: CheckinState, keys: readonly string[], t: Translate = s => s): string {
  const names = keys.map(k => checkinLabel(S, k, t)).filter((n): n is string => !!n)
  return names.length ? names.join(', ') + '.' : ''
}
