/* The parts of the owner's profile the server reads itself: the reminder tick, the nudge check,
   the check-in reminder, the language of a push and the media store. The profile is the app's
   document (frontend/src/types/model.ts describes all of it), put back together from the records
   (records.ts cachedProfile); the server never validates it as a whole, so every field is
   optional and every reader stays tolerant of a value of another shape, as the JavaScript was.
   Types only: nothing here exists at run time. */

export interface Workout {
  id?: string
  name?: string
  /** The date it counts for, 'YYYY-MM-DD'. */
  d?: string
  /** When it started (ms). */
  start?: number
  routineId?: string
  routineIds?: unknown
  media?: unknown
  [field: string]: unknown
}

export interface Routine {
  id?: string
  name?: string
  /** An icon key ('dumbbell') or, from before the glyph redesign, an emoji. */
  emoji?: string
  [field: string]: unknown
}

/** The floating coach week (queue.ts). */
export interface Queue {
  ids?: unknown
  startsOn?: unknown
  since?: number
  strict?: boolean
  rotationId?: string
  [field: string]: unknown
}

export interface Reminder {
  on?: boolean
  time?: string
  tz?: string
  nudge?: boolean
  tone?: string
  [field: string]: unknown
}

export interface Profile {
  /** The IANA zone the phone stamps on every load. */
  tz?: unknown
  lang?: string
  workouts?: (Workout | null)[]
  routines?: (Routine | null)[]
  queue?: Queue | null
  /** Per-date overrides: 'rest', a routine id, or a pin on a queue session. */
  dayPlan?: Record<string, string>
  /** Weekday (0 Sunday) to a routine id, or a list of them. */
  week?: Record<number, string | string[] | null | undefined>
  weekStart?: number
  reminder?: Reminder | null
  checkinReminder?: unknown
  dayNotes?: unknown
  bodyweight?: unknown
  measurements?: unknown
  dayPhotos?: unknown
  [field: string]: unknown
}
