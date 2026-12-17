// The journal (Stats → More → Journal): every note the app keeps, in one feed.
//
// Notes live where they were written and stay there: a workout's own note on the workout, an
// exercise's note for the day on its entry, a set's on the set (core/set-notes.ts), the standing note
// in S.exNotes, a routine's tip on its slot (#1003), a day off's in S.dayNotes, a check-in's on the
// measurement entry, a sauna's on the recovery session. The journal only reads them back, so nothing
// is stored twice and an edit anywhere shows here at once. The two things it keeps itself:
//
//   S.journalFolders = { '<id>': { name, filter: { kinds, exId, from, to, q, media }, _ts }, … }
//     A folder is a saved filter, not a box: a note is never filed, it turns up in every folder
//     whose filter it matches. Cleared with a stamped empty entry, like every STAMPED_MAPS map.
//
//   S.gymNotes = { '<gymId>|<exId>': { text, _ts }, '<gymId>|*': { text, _ts }, … }
//     A note pinned at one gym (an equipment profile, lib/gym-inventory.ts): "seat 4, pad 2" is only
//     true at the gym with that machine. With an exercise it shows on that exercise in the workout,
//     without one ('*') at the top of the workout, both only while that gym is the active one.
import { NOTE_MAX } from '@forklift/core/history'
import { setNoteOf } from '@forklift/core/set-notes'
import { dayNoteOf, DAY_NOTE_LABEL, type DayNoteTag } from '@forklift/core/day-notes'
import { workoutMediaOf } from '@forklift/core/media-refs'
import { gymsOf, activeGym } from './gym-inventory.ts'
import type { EquipProfile, State } from '@forklift/core/model'

type Profile = Partial<State> | null | undefined
type Obj = Record<string, unknown>

/** One note in the feed. `key` is stable across renders, for React and for opening one. */
export interface JournalNote {
  key: string
  kind: string
  text: string
  /** Its day; null for a note without one (always-on, tips, gym pins). */
  d: string | null
  title?: string
  exId?: string
  wid?: string
  gymId?: string
  routineId?: string
  setNo?: number
  pinned?: boolean
  media?: boolean
  tag?: DayNoteTag
  /** A gym pin's day it was set. */
  since?: string | null
}
/** A saved filter; every field optional. */
export interface NoteFilter {
  kinds?: string[]
  exId?: string
  from?: string
  to?: string
  q?: string
  media?: boolean
}
export interface JournalFolder {
  id: string
  name: string
  filter: NoteFilter
}
/** S.journalFolders / S.gymNotes entries: a value, or a stamped clear. */
type FolderEntry = { name: string; filter: NoteFilter; _ts: number } | { _ts: number }
type GymNoteEntry = { text: string; _ts: number } | { _ts: number }

// In the order the filter offers them. Labels are English source strings.
export const NOTE_KINDS: readonly string[] = [
  'workout',
  'exercise',
  'set',
  'standing',
  'tip',
  'gym',
  'body',
  'day',
  'recovery'
]
export const NOTE_KIND_LABEL: Record<string, string | undefined> = {
  workout: 'Workout notes',
  exercise: 'Exercise notes',
  set: 'Set notes',
  standing: 'Always-on notes',
  tip: 'Routine tips',
  gym: 'Gym pins',
  body: 'Check-in notes',
  day: 'Day notes',
  recovery: 'Recovery notes'
}
export const NOTE_KIND_ICON: Record<string, string | undefined> = {
  workout: 'note',
  exercise: 'dumbbell',
  set: 'list',
  standing: 'info',
  tip: 'lightbulb',
  gym: 'mapPin',
  body: 'ruler',
  day: 'calendar',
  recovery: 'sparkles'
}
// Kinds that are about one exercise, and so can be pinned at a gym for it.
export const EXERCISE_KINDS: ReadonlySet<string> = new Set(['exercise', 'set', 'standing', 'tip', 'gym'])
export const FOLDERS_MAX = 30
export const ANY_EX = '*'

const isMap = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)
const ISO = /^\d{4}-\d{2}-\d{2}$/
const txt = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')
const dayOfTs = (ts: unknown): string | null => {
  const n = Number(ts)
  if (!(n > 0)) return null
  const d = new Date(n)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const wkey = (w: { id?: unknown; d?: unknown; start?: unknown } | null | undefined): string =>
  w?.id != null ? String(w.id) : `${String(w?.d)}|${String(w?.start)}`

/**
 * Every note, newest first; notes without a day of their own (always-on, tips, gym pins) after the
 * dated ones. Each is { key, kind, text, d (or null), title?, exId?, wid?, gymId?, routineId?,
 * pinned?, media?, tag?, recKind? }. `key` is stable across renders, for React and for opening one.
 */
export function collectNotes(S: Profile): JournalNote[] {
  const out: JournalNote[] = []
  workoutNotes(S, out)
  bodyNotes(S, out)
  dayNotes(S, out)
  // Newest day first; within a day the order they were found in (a workout's notes stay together).
  // Every one of these has its day.
  const dated = out
    .map((n, i) => [n, i] as const)
    .sort((a, b) =>
      (a[0].d as string) < (b[0].d as string) ? 1 : (a[0].d as string) > (b[0].d as string) ? -1 : a[1] - b[1]
    )
    .map(([n]) => n)

  const undated: JournalNote[] = []
  standingNotes(S, undated)
  tipNotes(S, undated)
  gymNotes(S, undated)
  return [...dated, ...undated]
}

// A workout's own note, its exercises' notes and its sets' notes.
function workoutNotes(S: Profile, out: JournalNote[]): void {
  for (const w of Array.isArray(S?.workouts) ? S.workouts : []) {
    if (!w || !ISO.test(String(w.d || ''))) continue
    const wid = wkey(w)
    const media = workoutMediaOf(w, Infinity).length > 0
    const base = { d: w.d, wid, title: w.name || '', ...(media ? { media: true } : {}) }
    if (txt(w.note)) out.push({ key: 'w:' + wid, kind: 'workout', text: txt(w.note), ...base })
    ;(Array.isArray(w.entries) ? w.entries : []).forEach((en, ei) => {
      if (!en) return
      if (txt(en.note))
        out.push({
          key: `e:${wid}:${ei}`,
          kind: 'exercise',
          text: txt(en.note),
          exId: en.id,
          ...(en.notePin ? { pinned: true } : {}),
          ...base
        })
      ;(Array.isArray(en.sets) ? en.sets : []).forEach((s, si) => {
        const n = setNoteOf(s)
        if (n) out.push({ key: `s:${wid}:${ei}:${si}`, kind: 'set', text: n, exId: en.id, setNo: si + 1, ...base })
      })
    })
  }
}

function bodyNotes(S: Profile, out: JournalNote[]): void {
  const measurements = (Array.isArray(S?.measurements) ? S.measurements : []) as ({
    d?: string
    note?: unknown
  } | null)[]
  for (const m of measurements) {
    if (m?.d && ISO.test(m.d) && txt(m.note)) out.push({ key: 'm:' + m.d, kind: 'body', text: txt(m.note), d: m.d })
  }
}

function dayNotes(S: Profile, out: JournalNote[]): void {
  for (const d of Object.keys(isMap(S?.dayNotes) ? S.dayNotes : {})) {
    const n = dayNoteOf(S, d)
    if (n && n.text)
      out.push({
        key: 'd:' + d,
        kind: 'day',
        text: n.text,
        d,
        ...(n.tag ? { tag: n.tag, title: DAY_NOTE_LABEL[n.tag] } : {})
      })
  }
}

function standingNotes(S: Profile, undated: JournalNote[]): void {
  for (const [exId, v] of Object.entries(isMap(S?.exNotes) ? S.exNotes : {})) {
    if (txt(v)) undated.push({ key: 'x:' + exId, kind: 'standing', text: txt(v), d: null, exId })
  }
}

function tipNotes(S: Profile, undated: JournalNote[]): void {
  for (const r of (Array.isArray(S?.routines) ? S.routines : []) as (State['routines'][number] | null)[]) {
    if (!r) continue
    ;(Array.isArray(r.ex) ? r.ex : []).forEach((slot, i) => {
      if (slot && txt(slot.note))
        undated.push({
          key: `t:${r.id}:${i}`,
          kind: 'tip',
          text: txt(slot.note),
          d: null,
          exId: slot.id,
          routineId: r.id,
          title: r.name || ''
        })
    })
  }
}

function gymNotes(S: Profile, undated: JournalNote[]): void {
  const gyms = new Map<string, EquipProfile>(gymsOf(S).map(g => [String(g.id), g]))
  for (const [k, raw] of Object.entries(isMap(S?.gymNotes) ? S.gymNotes : {})) {
    const p = readGymNoteKey(k)
    const v = isMap(raw) ? raw : null
    const gym = p && gyms.get(p.gymId)
    if (!p || !v || !txt(v.text) || !gym) continue
    undated.push({
      key: 'g:' + k,
      kind: 'gym',
      text: txt(v.text),
      d: null,
      since: dayOfTs(v._ts),
      gymId: p.gymId,
      title: gym.name || '',
      ...(p.exId !== ANY_EX ? { exId: p.exId } : {})
    })
  }
}

/** A clean filter: every field optional, junk dropped. */
export function normFilter(f: unknown): NoteFilter {
  const o: Obj = isMap(f) ? f : {}
  const kinds = Array.isArray(o.kinds)
    ? [...new Set((o.kinds as unknown[]).filter((k): k is string => NOTE_KINDS.includes(k as string)))]
    : []
  const out: NoteFilter = {}
  if (kinds.length && kinds.length < NOTE_KINDS.length) out.kinds = kinds
  if (typeof o.exId === 'string' && o.exId) out.exId = o.exId.slice(0, 80)
  if (typeof o.from === 'string' && ISO.test(o.from)) out.from = o.from
  if (typeof o.to === 'string' && ISO.test(o.to)) out.to = o.to
  if (out.from && out.to && out.from > out.to) [out.from, out.to] = [out.to, out.from]
  const q = txt(o.q).slice(0, 80)
  if (q) out.q = q
  if (o.media === true) out.media = true
  return out
}

/** Whether the filter narrows anything at all. */
export const filterIsEmpty = (f: unknown): boolean => Object.keys(normFilter(f)).length === 0

// Case and accent blind, so "presion" finds "presión".
const fold = (s: unknown): string =>
  String(s || '')
    .toLocaleLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')

/**
 * The notes `filter` lets through. A date range keeps only dated notes, since an always-on note has
 * no day to fall in. `nameOf(exId)` lets the text search find a note by its exercise's name too.
 */
export function filterNotes(
  notes: readonly JournalNote[],
  filter: unknown,
  nameOf: ((exId: string) => string) | null = null
): JournalNote[] {
  const f = normFilter(filter)
  const kinds = f.kinds ? new Set(f.kinds) : null
  const q = f.q ? fold(f.q) : ''
  return notes.filter(n => {
    if (kinds && !kinds.has(n.kind)) return false
    if (f.exId && n.exId !== f.exId) return false
    if ((f.from || f.to) && !n.d) return false
    if (f.from && (n.d as string) < f.from) return false
    if (f.to && (n.d as string) > f.to) return false
    if (f.media && !n.media) return false
    if (q) {
      const hay = fold(n.text) + ' ' + fold(n.title) + (n.exId && nameOf ? ' ' + fold(nameOf(n.exId)) : '')
      if (!hay.includes(q)) return false
    }
    return true
  })
}

/** How many notes each kind has, for the filter's chips. */
export function kindCounts(notes: readonly JournalNote[]): Record<string, number | undefined> {
  const out: Record<string, number | undefined> = {}
  for (const n of notes) out[n.kind] = (out[n.kind] || 0) + 1
  return out
}

/** The exercises that have a note, most noted first, for the filter's exercise picker. */
export function notedExercises(notes: readonly JournalNote[]): { id: string; count: number }[] {
  const n = new Map<string, number>()
  for (const x of notes) if (x.exId) n.set(x.exId, (n.get(x.exId) || 0) + 1)
  return [...n.entries()].sort((a, b) => b[1] - a[1]).map(([id, count]) => ({ id, count }))
}

/* ---------- folders: saved filters ---------- */

/** Every folder, alphabetical, as { id, name, filter }. */
export function foldersOf(S: Profile): JournalFolder[] {
  const map: Obj = isMap(S?.journalFolders) ? S.journalFolders : {}
  const out: JournalFolder[] = []
  for (const [id, raw] of Object.entries(map)) {
    const v = isMap(raw) ? raw : null
    const name = txt(v?.name).slice(0, 40)
    if (v && name) out.push({ id, name, filter: normFilter(v.filter) })
  }
  return out.sort((a, b) => a.name.localeCompare(b.name))
}

/** S.journalFolders with `id` set to { name, filter } (or cleared with null), stamped `now`. */
export function withFolder(
  map: unknown,
  id: string,
  folder: { name?: unknown; filter?: unknown } | null | undefined,
  now = Date.now()
): Record<string, unknown> {
  const name = txt(folder?.name).slice(0, 40)
  const entry: FolderEntry = folder && name ? { name, filter: normFilter(folder.filter), _ts: now } : { _ts: now }
  return { ...(isMap(map) ? map : {}), [id]: entry }
}

/* ---------- gym pins ---------- */

export const gymNoteKey = (gymId: unknown, exId: string | null | undefined = ANY_EX): string =>
  `${gymId}|${exId || ANY_EX}`
export function readGymNoteKey(k: string): { gymId: string; exId: string } | null {
  const i = String(k).indexOf('|')
  if (i <= 0 || i === k.length - 1) return null
  return { gymId: k.slice(0, i), exId: k.slice(i + 1) }
}

/** The note pinned for `exId` (or the whole workout, ANY_EX) at the active gym, or null. */
export function gymNoteFor(S: Profile, exId: string = ANY_EX): { text: string; gym: EquipProfile } | null {
  const g = activeGym(S)
  if (!g) return null
  const v = isMap(S?.gymNotes) ? S.gymNotes[gymNoteKey(g.id, exId)] : null
  const text = txt(isMap(v) ? v.text : null)
  return text ? { text, gym: g } : null
}

/** The text pinned for `exId` at `gymId`, '' for none. */
export const gymNoteText = (S: Profile, gymId: unknown, exId: string = ANY_EX): string => {
  const v = isMap(S?.gymNotes) ? S.gymNotes[gymNoteKey(gymId, exId)] : null
  return txt(isMap(v) ? v.text : null)
}

/** S.gymNotes with the pin at `gymId` for `exId` set to `text` (blank clears it), stamped `now`. */
export function withGymNote(
  map: unknown,
  gymId: unknown,
  exId: string | null | undefined,
  text: unknown,
  now = Date.now()
): Record<string, unknown> {
  const clean = String(text ?? '')
    .trim()
    .slice(0, NOTE_MAX)
  const entry: GymNoteEntry = clean ? { text: clean, _ts: now } : { _ts: now }
  return { ...(isMap(map) ? map : {}), [gymNoteKey(gymId, exId)]: entry }
}
