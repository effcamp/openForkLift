// Per-exercise rows for the Strength view: best estimated 1RM from the user's own logged
// sets, the exercise's OWN retained-strength decay (same 14-day plateau / 28-day half-life
// / 0.5 floor model as the muscle map, applied to the exercise's last done work set), and
// the expected CURRENT 1RM (= estimate x decay). The body map keeps the per-muscle model;
// the exercise list deliberately reads per-exercise, so an old exercise shows its own
// decline even when its muscle is kept fresh by other work. Muscle mapping is
// catalogue-first (EXIDX), exactly like the fatigue/strength maps, falling back to the
// logged snapshot (muscleWeights) for exercises no longer in the catalogue.
import { best1RM } from '@forklift/core/onerm'
import { entriesForExercise, workoutAt } from '@forklift/core/history'
import { STRENGTH_FULL_MS, STRENGTH_HALF_LIFE_MS, STRENGTH_FLOOR, halfLifeDecay } from './recovery.ts'
import { musclesOf, muscleWeightsOf } from '@forklift/core/muscles'
import { EXIDX } from '@forklift/core/exercises'
import { hasCompletedWork, isWarmupRow } from '@forklift/core/workout-model'
import { exerciseNameFor } from '@forklift/core/i18n'
import type { Entry, SetRow, State, Workout } from '@forklift/core/model'

/** A logged entry with the exercise facts it kept (a deleted custom exercise's name and muscles). */
type SavedEntry = Entry & {
  n?: string
  mv?: unknown
  muscleWeights?: Record<string, unknown> | null
  muscleSnapshot?: { n?: string; muscleWeights?: Record<string, unknown> | null; [key: string]: unknown } | null
}
interface Occurrence {
  entry: SavedEntry
  day: string | null
  timestamp: number
  order: number
}
/** One exercise's strength: its best estimate, the muscle it works most, and how much is left. */
export interface StrengthRow {
  id: string
  name: string
  est: number
  estDate: string
  primary: string | null
  decay: number
  current: number
}

const round1 = (value: number): number => Math.round(value * 10) / 10

// Same retained-strength curve the muscle map uses, applied to one exercise's age.
function strengthFromAge(ageMs: number): number {
  if (!Number.isFinite(ageMs) || ageMs < 0) return STRENGTH_FLOOR
  if (ageMs <= STRENGTH_FULL_MS) return 1
  return Math.max(STRENGTH_FLOOR, halfLifeDecay(ageMs - STRENGTH_FULL_MS, STRENGTH_HALF_LIFE_MS))
}

// Timestamp of the exercise's latest completed WORK set (warm-ups excluded - they are prep,
// not stimulus, and the strength model is built on effective work).
function lastWorkSetAt(S: State | null | undefined, id: string): number | null {
  let latest = -Infinity
  for (const workout of S?.workouts || []) {
    const ts = workoutAt(workout)
    if (!Number.isFinite(ts) || ts <= latest) continue
    const entries = entriesForExercise(workout, id)
    if (entries.some(entry => (entry.sets || []).some((s: SetRow) => hasCompletedWork(s) && !isWarmupRow(s))))
      latest = ts
  }
  return Number.isFinite(latest) ? latest : null
}

function snapshotWeights(entry: SavedEntry | null | undefined): Record<string, number> {
  const catalogue = entry && typeof entry === 'object' ? EXIDX[entry.id] : null
  if (catalogue) return musclesOf(catalogue)
  const direct = entry && typeof entry === 'object' ? entry.muscleWeights || entry.muscleSnapshot?.muscleWeights : null
  if (direct && typeof direct === 'object' && !Array.isArray(direct) && Object.keys(direct).length) {
    // Read through the muscle model, so a snapshot from before the 1.4.5 split (#638) names the
    // shoulder heads and the lats like everything else.
    const model =
      entry?.muscleSnapshot?.muscleWeights === direct ? entry.muscleSnapshot : { mv: entry?.mv, muscleWeights: direct }
    const read = muscleWeightsOf(model)
    if (Object.keys(read).length) return Object.fromEntries(Object.entries(read).filter(([, w]) => w > 0))
    // The values pass through as saved (a numeric string stays one); they compare as numbers.
    return Object.fromEntries(
      Object.entries(direct).filter(([, value]) => {
        const weight = Number(value)
        return Number.isFinite(weight) && weight > 0
      })
    ) as Record<string, number>
  }
  return musclesOf(entry)
}

// Highest-weight muscle of an exercise - used for the primary/secondary badge and the
// per-muscle link, not for the decay (the exercise's own decay is what the row shows).
export function primaryMuscleOf(entry: SavedEntry | null | undefined): { slug: string; weight: number } | null {
  const weights = snapshotWeights(entry)
  let best: { slug: string; weight: number } | null = null
  for (const [slug, weight] of Object.entries(weights)) {
    if (!best || weight > best.weight) best = { slug, weight }
  }
  return best
}

function resolvedExerciseName(entry: SavedEntry | null | undefined): string | null {
  // Imported history often has no name snapshot (entries are { id, sets, topW }) - the
  // catalogue (or the registered custom) is the canonical name source.
  const ex = entry && typeof entry === 'object' ? EXIDX[entry.id] : null
  if (ex?.n) return exerciseNameFor(ex)
  if (entry?.muscleSnapshot?.n) return entry.muscleSnapshot.n
  return entry && typeof entry === 'object' && entry.n ? entry.n : null
}

function workoutDay(workout: Workout | null | undefined): string | null {
  const day = workout?.d
  return typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : null
}

function entriesWithId(S: State | null | undefined, id: string): Occurrence[] {
  let order = 0
  return (S?.workouts || []).flatMap(workout =>
    entriesForExercise(workout, id).map(entry => ({
      entry,
      day: workoutDay(workout),
      // -Infinity, not NaN: isNewerOccurrence compares these with `!==` then `>`, and a NaN pair
      // would answer "not equal, not greater" instead of falling through to insertion order.
      timestamp: Number.isFinite(workoutAt(workout)) ? workoutAt(workout) : -Infinity,
      order: order++
    }))
  )
}

const hasSavedMetadata = (entry: SavedEntry | null | undefined): boolean =>
  Boolean(
    entry?.n ||
      (entry?.muscleWeights && Object.keys(entry.muscleWeights).length) ||
      (entry?.muscleSnapshot && Object.keys(entry.muscleSnapshot).length)
  )

function isNewerOccurrence(a: Occurrence, b: Occurrence | null): boolean {
  if (!b) return true
  if (a.day && b.day && a.day !== b.day) return a.day > b.day
  if (a.day !== b.day) return !!a.day
  if (a.timestamp !== b.timestamp) return a.timestamp > b.timestamp
  return a.order > b.order
}

// Use the latest dated occurrence that carries a snapshot for display metadata, while keeping
// the latest dated occurrence as a fallback for old history. The catalogue still wins for built-ins.
function representativeEntry(occurrences: readonly Occurrence[]): SavedEntry | null {
  let fallback: Occurrence | null = null
  let withMetadata: Occurrence | null = null
  for (const occurrence of occurrences) {
    if (isNewerOccurrence(occurrence, fallback)) fallback = occurrence
    if (hasSavedMetadata(occurrence.entry) && isNewerOccurrence(occurrence, withMetadata)) withMetadata = occurrence
  }
  return (withMetadata || fallback)?.entry || null
}

/**
 * Strength rows for every exercise with an estimate: best estimated 1RM (work sets only,
 * warm-ups excluded), the estimate's date, the exercise's primary muscle, the exercise's
 * OWN decay (from its last done work set), and the expected current 1RM (estimate x decay).
 * Sorted by expected current 1RM, strongest first. Exercises without a usable estimate are
 * omitted - a made-up number is worse than no number.
 */
export function strengthExerciseRows(S: State, now: unknown): StrengthRow[] {
  const workouts = S?.workouts || []
  const ids = [...new Set(workouts.flatMap(w => (w.entries || []).map((e: Entry) => e.id)))]
  const rows: StrengthRow[] = []
  for (const id of ids) {
    const best = best1RM(S, id)
    if (!best) continue
    const entry = representativeEntry(entriesWithId(S, id))
    const lastAt = lastWorkSetAt(S, id)
    const decay = lastAt == null ? STRENGTH_FLOOR : strengthFromAge(Number(now) - lastAt)
    rows.push({
      id,
      name: resolvedExerciseName(entry) || id,
      est: best.est,
      estDate: best.d,
      primary: primaryMuscleOf(entry)?.slug ?? null,
      decay,
      current: round1(best.est * decay)
    })
  }
  return rows.sort((a, b) => b.current - a.current || String(a.name).localeCompare(String(b.name)))
}

/**
 * Strength rows for exercises with positive resolved muscle credit for `slug`; catalogue
 * metadata takes precedence over saved snapshots when available. Each row keeps the exercise's
 * OWN decay and expected current 1RM - the tapped muscle filters the list, not the row's metrics.
 */
export function strengthExerciseRowsForMuscle(
  S: State,
  now: unknown,
  slug: string
): (StrengthRow & { weight: number })[] {
  const seen = new Map<string, StrengthRow & { weight: number }>()

  for (const metric of strengthExerciseRows(S, now)) {
    const entries = entriesWithId(S, metric.id)
    const entry = representativeEntry(entries)
    // A deleted custom exercise may have snapshots on more than one occurrence. The latest
    // metadata-bearing snapshot answers the muscle filter, without mutating either record.
    const weight = snapshotWeights(entry)[slug]
    if (!weight) continue
    const primary = primaryMuscleOf(entry)
    seen.set(metric.id, {
      id: metric.id,
      name: resolvedExerciseName(entry) || metric.id,
      weight,
      primary: primary ? primary.slug : null,
      est: metric.est,
      estDate: metric.estDate,
      decay: metric.decay,
      current: metric.current
    })
  }
  return [...seen.values()].sort((a, b) => b.current - a.current || String(a.name).localeCompare(String(b.name)))
}
