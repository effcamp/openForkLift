// One note per day (docs/WAVE2_DESIGN.md, one day note): a quick pick ("Sick", "Travelling") and
// a line of your own, on any day, trained or not. The note is about the day, not about training,
// so Wave 3's food screens show the same one. Only a quick pick excuses the day: the missed-day
// nudge (lib/nudge.ts, and its server copy src/services/api/nudge.ts) and the workout-day reminder leave it
// alone. A line of text alone ("dinner out") does not. The calendar, the heatmap and the week
// strip show a note instead of an empty planned day.
//
// Stored per day, the way a plate-loading choice is (lib/plates.ts):
//
//   S.dayNotes = { '2026-10-08': { tag: 'sick', text: 'Flu, back Monday', _ts }, … }
//
// Each day is one entry with the time it was last written, so two devices that each noted a
// different day keep both, and the same day keeps the later note (lib/sync-merge.ts
// mergeStampedMap). Taking a note away is a stamped empty entry (`{ _ts }`), not a deleted key:
// a delete would come straight back from the other device's copy on the next sync.
//
// Any day can take a line of text ("dinner out" on Friday). The quick picks are for today and the
// days before: a "Sick" on a future day reads as permission to skip it.
import { NOTE_MAX } from './history.ts'
import { todayISO } from './format.ts'
import type { State } from '../types/model.ts'

/** The quick picks, in the order the sheet shows them. Labels are English source strings. */
export const DAY_NOTE_TAGS = ['sick', 'travel', 'rest', 'injured'] as const
export type DayNoteTag = (typeof DAY_NOTE_TAGS)[number]
export const DAY_NOTE_LABEL: Record<DayNoteTag, string> = {
  sick: 'Sick',
  travel: 'Travelling',
  rest: 'Rest day',
  injured: 'Injured'
}
// Icons the set already has (components/Icon.tsx): under the weather, away, asleep, ouch.
export const DAY_NOTE_ICON: Record<DayNoteTag, string> = {
  sick: 'cloud',
  travel: 'globe',
  rest: 'moon',
  injured: 'warning'
}

/** A day's note as read back: its quick pick, its text, or both. */
export interface DayNote {
  tag: DayNoteTag | null
  text: string
}

const isMap = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const isTag = (v: unknown): v is DayNoteTag => (DAY_NOTE_TAGS as readonly unknown[]).includes(v)
const ISO = /^\d{4}-\d{2}-\d{2}$/

/** A stored entry read back: { tag, text } with the junk left out, or null for none or a cleared one. */
export function readDayNote(entry: unknown): DayNote | null {
  if (!isMap(entry)) return null
  const tag = isTag(entry.tag) ? entry.tag : null
  const text = typeof entry.text === 'string' ? entry.text.trim().slice(0, NOTE_MAX) : ''
  return tag || text ? { tag, text } : null
}

/** The note on `iso`, or null. */
export const dayNoteOf = (S: Partial<State> | null | undefined, iso: string): DayNote | null => {
  const notes = S?.dayNotes
  return readDayNote(isMap(notes) ? notes[iso] : null)
}

/** Whether `iso` is excused: its note has a quick pick. The nudge and the reminder skip such a day. */
export const excusedOn = (S: Partial<State> | null | undefined, iso: string): boolean => !!dayNoteOf(S, iso)?.tag

/** Whether `iso` can take a note at all: any real date. */
export const canNoteDay = (iso: unknown): boolean => ISO.test(String(iso || ''))

/** Whether `iso` can take a quick pick: today or earlier. */
export const canTagDay = (iso: unknown, today: string = todayISO()): boolean =>
  typeof iso === 'string' && ISO.test(iso) && iso <= today

/**
 * S.dayNotes with `iso` set to `note` ({ tag, text }), stamped `now`. An empty note (no tag, no
 * text) is written as a cleared entry, so the removal syncs (see the top of this file).
 */
export function withDayNote(
  map: unknown,
  iso: string,
  note: unknown,
  now: number = Date.now()
): Record<string, unknown> {
  const clean = readDayNote(note)
  const entry = clean
    ? { ...(clean.tag ? { tag: clean.tag } : {}), ...(clean.text ? { text: clean.text } : {}), _ts: now }
    : { _ts: now }
  return { ...(isMap(map) ? map : {}), [iso]: entry }
}

/** The label a note reads as in a list or a tooltip: its quick pick, its text, or both. */
export function dayNoteLine(note: DayNote | null | undefined, tr: (s: string) => string = s => s): string {
  if (!note) return ''
  const label = note.tag ? tr(DAY_NOTE_LABEL[note.tag]) : ''
  return label && note.text ? `${label} · ${note.text}` : label || note.text
}
