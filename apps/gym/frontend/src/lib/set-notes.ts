// A short note on one set (set menu → Note): "grip slipped", "a little twinge", "felt easy". It
// rides on the set row as `note` (on a per-side set the row, not a side; on a timed per-side pair
// the L row, where the menu opens), is kept when the workout is saved, and shows as a small line
// under the row in the workout and after the set in History. It goes into the CSV export
// (`set_note`), MCP get_workout (`sets[].note`) and, like a workout's own note, the Coach's full
// workouts (api/coach/core/payload.js cleanWorkout); never into share cards or the PDF's numbers.
import { textOf } from './text.ts'

// Control characters, which a typed or imported text has no use for.
// oxlint-disable-next-line no-control-regex -- they are what it takes out
const CONTROL = /[\u0000-\u001f\u007f]/g

export const SET_NOTE_MAX = 140

/** The set's note, trimmed, or '' when it has none. */
export const setNoteOf = (s: { note?: unknown } | null | undefined): string =>
  s && typeof s.note === 'string' ? s.note.trim() : ''

/** `row` with `text` as its note (cut to SET_NOTE_MAX), or without one when `text` is blank. */
export function withSetNote<T extends { note?: unknown }>(
  row: T | null | undefined,
  text: unknown
): Omit<T, 'note'> | (Omit<T, 'note'> & { note: string }) {
  const note = textOf(text ?? '')
    .replace(CONTROL, ' ')
    .trim()
    .slice(0, SET_NOTE_MAX)
  const { note: _old, ...rest } = row ?? ({} as T)
  return note ? { ...rest, note } : rest
}
