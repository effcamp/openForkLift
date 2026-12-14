// The check-in reminder's web push (frontend/src/lib/checkin-reminder.ts): which days owe one, read
// from the profile the way the phone reads it. A hand copy of the frontend's dueKeys and dueKind,
// since the api image has no frontend: change both together (test/checkin-reminder.test.js runs the
// same cases as frontend/src/lib/checkin-reminder.test.js). The words are generated into
// checkin-copy.ts from the frontend's packs (scripts/build-checkin-copy.mjs).
import { CHECKIN_COPY } from './checkin-copy.ts'
import type { CheckinCopy } from './checkin-copy.ts'
import type { Profile } from './profile.ts'

type Map_ = Record<string, unknown>
export interface CheckinItem {
  every: number
  since?: string
}
export interface CheckinReminder {
  on: boolean
  time: string
  tz?: string
  items: Record<string, CheckinItem>
}
export type CheckinKind = 'both' | 'photos' | 'measure'

export const DEFAULT_TIME = '07:30'
export const EVERY_MAX = 90
export const OVERDUE_EVERY = 3
const BP_KEY = 'pair:bp'
const MIMES = new Set<unknown>(['image/jpeg', 'image/png', 'image/webp'])

const isMap = (v: unknown): v is Map_ => !!v && typeof v === 'object' && !Array.isArray(v)
const ISO = /^\d{4}-\d{2}-\d{2}$/
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/
const dayNum = (iso: string) => Math.round(new Date(iso + 'T12:00:00Z').getTime() / 86400000)
const num = (v: unknown) => (v != null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null)
// String(v || '') as the JavaScript had it: a number or any other value is read as its text.
// oxlint-disable-next-line typescript/no-base-to-string -- profile data may hold any value
const text = (v: unknown): string => String(v || '')
const str = (v: unknown) => (typeof v === 'string' ? v : String(v))

/** The settings with defaults: { on, time, tz?, items }. */
export function reminderOf(S: Profile | null | undefined): CheckinReminder {
  const r: Map_ = isMap(S?.checkinReminder) ? S.checkinReminder : {}
  const items: Record<string, CheckinItem> = {}
  for (const [k, v] of Object.entries(isMap(r.items) ? r.items : {})) {
    const e: Map_ = isMap(v) ? v : {}
    const every = Math.round(Number(e.every))
    if (!k || !(every >= 1)) continue
    // A since that passes ISO is a string's worth of date; it is kept as it came.
    items[k] = {
      every: Math.min(EVERY_MAX, every),
      ...(ISO.test(text(e.since)) ? { since: str(e.since) } : {})
    }
  }
  return {
    on: r.on === true,
    time: TIME.test(text(r.time)) ? str(r.time) : DEFAULT_TIME,
    ...(typeof r.tz === 'string' && r.tz ? { tz: r.tz } : {}),
    items
  }
}

// A photo is any picture the profile keeps on a workout or filed under a day; a video is not one.
const isPhoto = (m: unknown) => isMap(m) && m.kind === 'image' && typeof m.hash === 'string' && MIMES.has(m.mime)

const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const field = (o: unknown, k: string): unknown => (o != null && typeof o === 'object' ? (o as Map_)[k] : undefined)

export function lastLogged(S: Profile | null | undefined, key: string, iso = '9999-12-31'): string | null {
  let last: string | null = null
  // A date that passes ISO is a string; String() only says so.
  const see = (d: unknown) => {
    const s = text(d)
    if (ISO.test(s) && s <= iso && (!last || s > last)) last = s
  }
  if (key === 'weight') {
    for (const b of list(S?.bodyweight)) if (b && Number(field(b, 'w')) > 0) see(field(b, 'd'))
  } else if (key === 'photos') {
    for (const p of Object.values(isMap(S?.dayPhotos) ? S.dayPhotos : {})) if (isMap(p) && isPhoto(p.m)) see(p.d)
    for (const w of list(S?.workouts)) {
      const media = field(w, 'media')
      if (Array.isArray(media) && media.some(isPhoto)) see(field(w, 'd'))
    }
  } else {
    const k = key === BP_KEY ? 'bpSys' : key
    for (const e of list(S?.measurements)) {
      if (!e) continue
      const v = k.startsWith('other:')
        ? num(
            field(
              list(field(e, 'other')).find(o => field(o, 'id') === k.slice(6)),
              'value'
            )
          )
        : num(field(e, k))
      if (v != null && (k.startsWith('other:') ? v >= 0 : v > 0)) see(field(e, 'd'))
    }
  }
  return last
}

export function itemDue(item: CheckinItem, last: string | null, iso: string): boolean {
  const anchor = last && (!item.since || last > item.since) ? last : item.since || last
  if (!anchor) return true
  const days = dayNum(iso) - dayNum(anchor)
  if (days < item.every) return false
  return (days - item.every) % Math.min(item.every, OVERDUE_EVERY) === 0
}

export function dueKeys(S: Profile | null | undefined, iso: string): string[] {
  const r = reminderOf(S)
  if (!r.on) return []
  return Object.entries(r.items)
    .filter(([k, item]) => itemDue(item, lastLogged(S, k, iso), iso))
    .map(([k]) => k)
}

export function dueKind(keys: string[]): CheckinKind | null {
  const photos = keys.includes('photos'),
    measure = keys.some(k => k !== 'photos')
  return photos && measure ? 'both' : photos ? 'photos' : measure ? 'measure' : null
}

// de-CH is de with ß written ss, as in the frontend (lib/i18n-core.ts DERIVED_LOCALES).
function copyFor(lang: unknown): CheckinCopy {
  if (lang === 'de-CH') {
    const de = CHECKIN_COPY.de ?? CHECKIN_COPY.en
    const ch = (s: string) => s.replace(/ß/g, 'ss')
    return { title: ch(de.title), measure: ch(de.measure), photos: ch(de.photos), both: ch(de.both) }
  }
  return (typeof lang === 'string' ? CHECKIN_COPY[lang] : undefined) ?? CHECKIN_COPY.en
}

/** The push for a day with `kind` due, in the profile's language. */
export function checkinPush(lang: unknown, kind: CheckinKind | null): { title: string; body: string; tag: string } {
  const c = copyFor(lang)
  return { title: c.title, body: (kind && c[kind]) || c.measure, tag: 'checkin' }
}
