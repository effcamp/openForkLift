// Heart rate per set. Two optional fields on a logged set, written only when a watch measured
// something:
//
//   hr      { avg, max }  beats per minute while the set was done (from its start to its tick)
//   restHr  { avg, max }  during the rest after it
//
// Nothing else changes: a set without them is exactly the set it always was, and every reader
// that does not know them (older apps, the server, the exports) carries them along untouched.
//
// They come from the phone's health hub (hrFromSamples below), or from upstream's watch apps in an
// older log; the hub only ever fills a set that has none. A finished workout may carry the
// session's too:
//
//   hr      { avg, max, src, n }  src: 'watch' | 'hc' (Health Connect) | 'ah' (Apple Health),
//                                 n: how many samples it was worked out from
import { modeOf } from '@forklift/core/history'
import { isSideSet, dropsOf } from '@forklift/core/workout-model'
import { workoutTimes } from '@forklift/core/heart-zones'
import type { Entry, SetRow } from '@forklift/core/model'

/** A heart-rate reading over a set or a rest: whole beats per minute. */
export interface Hr {
  avg: number
  max: number
}
/** A [ms, bpm] sample. */
export type HrSample = [number, number]

const BPM_MIN = 25
const BPM_MAX = 250

/** { avg, max } as whole beats per minute, or null for anything that is not a plausible reading. */
export function sanitizeHr(v: unknown): Hr | null {
  if (!v || typeof v !== 'object') return null
  const r = v as { avg?: unknown; max?: unknown }
  const avg = Math.round(Number(r.avg)),
    max = Math.round(Number(r.max))
  if (!Number.isFinite(avg) || !Number.isFinite(max)) return null
  if (avg < BPM_MIN || avg > BPM_MAX || max < BPM_MIN || max > BPM_MAX || max < avg) return null
  return { avg, max }
}

/** " ♥ 132/151" after a set's label, or '' for a set without a reading. */
export function hrLabel(set: SetRow | null | undefined): string {
  const hr = sanitizeHr(set && set.hr)
  return hr ? ` ♥ ${hr.avg}/${hr.max}` : ''
}

/* ------------------------------------------------ heart rate read back from the phone's hub -- */
//
// Health Connect collects the heart rate every watch and band saves there: Garmin, Fitbit, Galaxy Watch, Pixel Watch, Polar, Amazfit, Xiaomi, Gadgetbridge...
// lib/health-sync.ts reads the samples between a finished workout's start and end; this works
// out which of them belong to which set. ForkLift keeps a tick per set (`at`), not a start, so a
// set's window is estimated: it ends at the tick and lasts as long as its reps, seconds or minutes
// take, but never starts before the set ahead of it was ticked. The rest after a set runs until the next one starts.

const REP_MS = 3000
const SET_MIN_MS = 15000
const SET_MAX_MS = 120000
// Ticks this close together were caught up after the fact, all in one go: they say nothing about
// when the set was done.
const WINDOW_MIN_MS = 5000
const REST_MIN_MS = 10000
const LAST_REST_MS = 5 * 60000
// Samples further apart than this (in the median) are too sparse for a set of thirty seconds: a
// band that saves one reading a minute. Then only the session gets a heart rate.
const SPARSE_GAP_MS = 20000
// A tick this far outside the session is not of it (a set edited the next day).
const SLACK_MS = 60000

const setLen = (row: { min?: unknown; sec?: unknown; r?: unknown } | null | undefined, mode: string): number => {
  if (mode === 'cardio') return (Number(row?.min) || 0) * 60000
  if (mode === 'time') return (Number(row?.sec) || 0) * 1000
  return Math.min(SET_MAX_MS, Math.max(SET_MIN_MS, Math.round(Number(row?.r) || 0) * REP_MS))
}

// One item per set that was done and ticked: its key ('entry:set'), its tick and how long it took
// (both sides of a per-side set, and the drops of a drop set, in it).
interface Ticked {
  key: string
  tick: number
  len: number
}
function tickedSets(w: { entries?: (Entry | null)[] | null } | null | undefined): Ticked[] {
  const out: Ticked[] = []
  ;(w?.entries || []).forEach((entry, ei) => {
    if (!entry) return
    const mode = modeOf({ ...entry.target, id: entry.id })
    ;(entry.sets || []).forEach((s: SetRow | null, si) => {
      if (!s) return
      const rows = isSideSet(s) ? [s.sides.L, s.sides.R].filter(x => x?.done === true) : s.done === true ? [s] : []
      if (!rows.length) return
      let tick = -Infinity,
        len = 0
      for (const row of rows) {
        const at = Number.isFinite(Number(row.at)) && Number(row.at) > 0 ? Number(row.at) : Number(s.at)
        if (Number.isFinite(at) && at > tick) tick = at
        len += setLen(row, mode)
        for (const d of dropsOf(row)) if (Number(d?.r) > 0) len += setLen(d, mode)
      }
      if (Number.isFinite(tick) && len > 0) out.push({ key: `${ei}:${si}`, tick, len })
    })
  })
  return out.sort((a, b) => a.tick - b.tick)
}

/** A set that was done and ticked, and since when. */
export interface SetWindow {
  key: string
  from: number
  tick: number
}
/** When each set of a workout between `start` and `end` was done, in the order they were ticked. */
export function setWindows(w: Parameters<typeof tickedSets>[0], start: number, end: number): SetWindow[] {
  let prevTick = start
  return tickedSets(w)
    .filter(x => x.tick >= start - SLACK_MS && x.tick <= end + SLACK_MS)
    .map(({ key, tick, len }) => {
      const from = Math.max(prevTick, tick - len)
      prevTick = Math.max(prevTick, tick)
      return { key, from, tick }
    })
}
/** Whether it says when the set was done: sets ticked in one go afterwards don't. */
export const isTimed = (x: SetWindow): boolean => x.tick - x.from >= WINDOW_MIN_MS

// The samples in [from, to], or (from, to] with `open`: a set's window and the rest after it
// share their boundary, the tick, which belongs to the set.
function stats(
  samples: readonly HrSample[],
  from: number,
  to: number,
  open: boolean = false
): { n: number; hr: Hr | null } {
  let n = 0,
    sum = 0,
    max = 0
  for (const [t, bpm] of samples) {
    if (t < from || (open && t === from) || t > to) continue
    n++
    sum += bpm
    if (bpm > max) max = bpm
  }
  return n ? { n, hr: sanitizeHr({ avg: sum / n, max }) } : { n: 0, hr: null }
}

/** Plausible [ms, bpm] pairs, oldest first. */
export function cleanSamples(samples: unknown): HrSample[] {
  const out: HrSample[] = []
  for (const x of Array.isArray(samples) ? (samples as unknown[]) : []) {
    const o = (x && typeof x === 'object' ? x : {}) as { t?: unknown; bpm?: unknown }
    const t = Number(Array.isArray(x) ? x[0] : o.t),
      bpm = Math.round(Number(Array.isArray(x) ? x[1] : o.bpm))
    if (Number.isFinite(t) && t > 0 && bpm >= BPM_MIN && bpm <= BPM_MAX) out.push([t, bpm])
  }
  return out.sort((a, b) => a[0] - b[0])
}

/**
 * The heart rate of a finished workout `w` from the hub's samples ([ms, bpm]):
 * { session: { avg, max } | null, n, sets: Map<'entry:set', { hr?, restHr? }> }. `n` is how many
 * samples fell inside the session. A set gets a reading only when at least one sample lies in its
 * window and the samples are dense enough to tell one set from the next; otherwise it is left as
 * it is (honest rather than interpolated), and only the session has one. Workouts without ticks
 * (logged before v1.3.x, or typed in afterwards) get the session only.
 */
/** What a session's samples say: the whole session's reading, the samples in it, and each set's. */
export interface HrRead {
  session: Hr | null
  n: number
  sets: Map<string, { hr?: Hr; restHr?: Hr }>
}
export function hrFromSamples(
  w: { start?: unknown; end?: unknown; pausedMs?: unknown; entries?: (Entry | null)[] | null } | null | undefined,
  samples: unknown
): HrRead {
  const out: HrRead = { session: null, n: 0, sets: new Map() }
  // From before its pauses: the sets done by then keep their ticks (core/workout-pause.ts).
  const times = workoutTimes(w)
  if (!times) return out
  const { start, end } = times
  const all = cleanSamples(samples).filter(([t]) => t >= start && t <= end + LAST_REST_MS)
  const inSession = stats(all, start, end)
  out.session = inSession.n >= 2 ? inSession.hr : null
  out.n = inSession.n
  if (!out.session) return out
  const gaps: number[] = []
  all.forEach(([t], i) => {
    const prev = all[i - 1]
    if (prev) gaps.push(t - prev[0])
  })
  gaps.sort((a, b) => a - b)
  if (!gaps.length || (gaps[gaps.length >> 1] ?? 0) > SPARSE_GAP_MS) return out
  const windows = setWindows(w, start, end)
  windows.forEach((x, i) => {
    const got: { hr?: Hr; restHr?: Hr } = {}
    if (isTimed(x)) {
      const s = stats(all, x.from, x.tick, true)
      if (s.hr) got.hr = s.hr
    }
    const next = windows[i + 1]
    const restTo = next ? next.from : Math.min(x.tick + LAST_REST_MS, Math.max(end, x.tick))
    if (restTo - x.tick >= REST_MIN_MS) {
      const r = stats(all, x.tick, restTo, true)
      if (r.hr) got.restHr = r.hr
    }
    if (got.hr || got.restHr) out.sets.set(x.key, got)
  })
  return out
}
