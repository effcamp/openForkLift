// The daily check-in's say in the recovery estimate (docs/design/FATIGUE_SETS_MODEL.md, "The daily check-in"). lib/recovery.ts
// works out from the training how much fatigue is left; this moves the hours of rest behind that number a little, for a
// day, by what was answered about the muscles. A nudge, never the truth:
//
//   - Sore: the places picked count as a day less rested, Meh as half a day. Never up into "fatigued", and a muscle
//     with nothing left from training stays at nothing.
//   - Fresh: every muscle counts as half a day more rested.
//   - Sore or Meh without a place says nothing of any muscle, and a place that was not picked is unknown, not fine.
//
// It wears off evenly over the day after the answer, and ends for a muscle that is trained again. While it wears off, rest
// counts double after Sore and half after Fresh, so resting never makes the number rise.
import { EXIDX } from '@forklift/core/exercises'
import { workoutAt } from '@forklift/core/history'
import { MUSCLES, musclesOf } from '@forklift/core/muscles'
import { DAY_MS } from '@forklift/core/time'
import type { State } from '@forklift/core/model'
import { activityStimuli } from './activities.ts'
import { asksWhere, readForm } from './daily-form.ts'
import { fatigueHalfLifeOf } from './recovery.ts'
import { spotMuscles } from './sore-spots.ts'

/** What it reads of the profile. */
type Profile = Pick<State, 'dayForm' | 'workouts' | 'activities' | 'activityRecovery'>

/** How long an answer counts. */
export const CHECK_IN_WEARS_OFF_MS = DAY_MS
/** The rest an answer takes away from a muscle, or (less than nothing) gives it, at the moment it is given. */
export const SORE_MS = DAY_MS
export const MEH_MS = DAY_MS / 2
export const FRESH_MS = -DAY_MS / 2
/** As far up as sore can bring a muscle: just inside "recovering" (lib/recovery-view.ts). */
export const SORE_CEILING = 0.49
// Fatigue from training below this is as good as gone, and no answer brings it back.
const NOTHING_LEFT = 0.01

/** What the check-in does to one muscle now. */
export interface Nudge {
  /** The fatigue by the training alone. */
  plain: number
  /** The rest it takes away now (less than nothing: gives), and how long until it has worn off. */
  byMs: number
  leftMs: number
}
export type Nudges = Readonly<Record<string, Nudge | undefined>>

// The clock a screen was drawn with may be a little behind an answer. One from further ahead is from a phone whose clock was
// wrong, and would neither wear off nor make way for the next.
const AHEAD_MS = 10 * 60e3

/** The last answer about the muscles that still counts at `now`, and how much of the day it has left. */
function lastAnswer(S: Profile, now: number) {
  let last: { form: NonNullable<ReturnType<typeof readForm>>; at: number } | null = null
  for (const entry of Object.values(S.dayForm ?? {})) {
    const form = readForm(entry)
    if (form?.fresh == null) continue
    const at = form.freshAt ?? entry?._ts ?? 0
    if (at <= now + AHEAD_MS && (!last || at > last.at)) last = { form, at }
  }
  const leftMs = last ? CHECK_IN_WEARS_OFF_MS - Math.max(0, now - last.at) : 0
  return last && leftMs > 0 ? { ...last, leftMs } : null
}

/** The muscles trained after `at`, in the gym or outside it. Training that was going on then is part of it: the answer was
    not about what it left behind. */
function trainedSince(S: Profile, at: number, now: number): Set<string> {
  const out = new Set<string>()
  for (const w of S.workouts ?? []) {
    if (!(Math.max(workoutAt(w), w.end ?? 0) > at)) continue
    for (const e of w.entries || [])
      if ((e.sets || []).some(s => s?.done === true))
        for (const slug of Object.keys(musclesOf(EXIDX[e.id] ?? e))) out.add(slug)
  }
  for (const a of activityStimuli(S, now)) if (a.timestamp > at) for (const slug of Object.keys(a.sets)) out.add(slug)
  return out
}

/**
 * `fatigue` (lib/recovery.ts fatigueOf at `now`) with the check-in counted, and the muscles it moved (`nudges`, by slug; for
 * lib/recovery-view.ts, which works out when they are ready). Without an answer that counts, `fatigue` itself.
 */
export function withCheckIn(
  fatigue: Record<string, number>,
  S: Profile,
  now: number
): { fatigue: Record<string, number>; nudges: Nudges } {
  const last = lastAnswer(S, now)
  if (!last) return { fatigue, nudges: {} }
  const { form, at, leftMs } = last
  const sore = asksWhere(form)
  const muscles = sore ? spotMuscles(form.where) : MUSCLES
  if (!muscles.length) return { fatigue, nudges: {} }
  const full = !sore ? FRESH_MS : (form.fresh ?? 0) < 3 ? SORE_MS : MEH_MS
  const byMs = (full * leftMs) / CHECK_IN_WEARS_OFF_MS
  const trained = trainedSince(S, at, now)
  const out = { ...fatigue }
  const nudges: Record<string, Nudge> = {}
  for (const slug of muscles) {
    const plain = fatigue[slug] || 0
    if ((sore && plain < NOTHING_LEFT) || trained.has(slug)) continue
    // The fatigue left is 1 - exp(-v), and v halves with every half-life of rest: so much less rest is v times 2^(…).
    const moved = 1 - (1 - plain) ** (2 ** (byMs / fatigueHalfLifeOf(slug)))
    const v = sore ? Math.max(plain, Math.min(moved, SORE_CEILING)) : moved
    // A muscle that is that tired anyway is not moved, and is more than a day from ready.
    if (v === plain) continue
    out[slug] = v
    if (plain >= NOTHING_LEFT) nudges[slug] = { plain, byMs, leftMs }
  }
  return { fatigue: out, nudges }
}
