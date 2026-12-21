// What each tile of the live workout widget says right now (lib/live-layout.ts has which tiles
// there are), worked out once here for every surface: the workout screen's card,
// Android's notification and the Home Screen widget. Plain text, finite and
// short (clip), so nothing a platform draws can be handed a NaN or a page of notes.
//
// Set tiles (the weight, the reps, the band...) are about one set, so the notification can
// carry them with each set it may move on to; the session's (heart rate, volume, the gym) are about
// now. A tile with nothing to say is left out (no heart rate without a source, no band on a set
// without one) and the surface simply does not draw it.
import { EXIDX } from '@forklift/core/exercises'
import { t } from '@forklift/core/i18n'
import { exerciseNameText, fmtNum, fmtVol } from '@forklift/core/format'
import {
  setLabel,
  supersetUnits,
  modeOf,
  isBw,
  EFFORT,
  effortOf,
  sessionVolume,
  exNoteFor
} from '@forklift/core/history'
import { viewRow, exUnitTag, exUnitOf } from '@forklift/core/ex-unit'
import { hasOpenSets, isSkipped, liveRows } from '@forklift/core/cut-sets'
import { hasCompletedWork, isWarmupRow } from '@forklift/core/workout-model'
import { elapsedMs } from '@forklift/core/workout-pause'
import { speedUnitOf, fmtSpeed } from '@forklift/core/speed'
import { distUnitOf, fmtDist } from '@forklift/core/distance'
import { hasIncline, hasLevel } from '@forklift/core/incline'
import { activeGym, gymLabel, gymsOf } from './gym-inventory.ts'
import { sanitizeHr } from './heart-rate.ts'
import { activeKcal, bodyKgFor } from './active-energy.ts'
import { plannedType } from './health-connect.ts'
import { TILES } from './live-layout.ts'
import { recordBaseline, recordHint, recordHintText, recordHintsOn } from './set-records.ts'
import { sessionHistory } from '@forklift/core/backfill'
import { entryDbLoad } from '@forklift/core/dumbbells'
import { formulaOf } from '@forklift/core/onerm'
import { setBandsOf, bandText, bandsOf } from '@forklift/core/bands'
import type { Entry, ExCfg, SetRow, State, Workout } from '@forklift/core/model'

type Maybe<T> = T | null | undefined
type Profile = State
/** The running session, as the tiles read it. */
type Active = Workout
/** The phone's own heart-rate reading, when there is one. */
export type LiveHr = Maybe<{ bpm?: number | null; [key: string]: unknown }>
export interface HeartNow {
  bpm: number
  src: 'live' | 'watch'
}
/** Tile key to the text it shows. */
export type TileValues = Record<string, string>

export const TEXT_MAX = 40
export const NOTE_MAX = 60

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const numish = (v: unknown): number | null => num(typeof v === 'string' && v.trim() !== '' ? Number(v) : v)

/** `s` as one line of at most `max` characters (whole letters, never half an emoji), or ''. */
export function clip(s: unknown, max: number = TEXT_MAX): string {
  if (s == null) return ''
  const one = String(s)
    .replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  const chars = Array.from(one)
  return chars.length <= max
    ? one
    : chars
        .slice(0, Math.max(1, max - 1))
        .join('')
        .trimEnd() + '…'
}

const exName = (e: Entry) =>
  EXIDX[e.id] ? exerciseNameText(EXIDX[e.id]) : String(e?.target?.name || e?.name || e?.id || '')

// The set's bands by name ("Red + Yellow", core/bands.ts), or the plan's when the set has none.
function bandsText(S: Profile, s: SetRow, cfg: Maybe<ExCfg>): string {
  const ids = setBandsOf(s).length ? setBandsOf(s) : setBandsOf({ bands: cfg?.bands })
  return ids.length ? bandText(ids, bandsOf(S)) : ''
}

/**
 * The heart rate to show: the phone's own live reading (headphones or a band that measure it) while
 * it is fresh, else the last set a watch measured. `{ bpm, src }`
 * with src 'live' or 'watch', or null.
 */
export function heartNow(A: Maybe<Pick<Active, 'entries'>>, live: LiveHr = null): HeartNow | null {
  const bpm = Math.round(Number(live?.bpm))
  if (bpm >= 25 && bpm <= 250) return { bpm, src: 'live' }
  let best: { bpm: number; at: number; src: 'watch' } | null = null
  for (const e of A?.entries || []) {
    for (const s of e?.sets || []) {
      const hr = s?.done ? sanitizeHr(s.hr) : null
      const at = num(s?.at) || 0
      if (hr && (!best || at >= best.at)) best = { bpm: hr.avg, at, src: 'watch' }
    }
  }
  return best ? { bpm: best.bpm, src: best.src } : null
}

/** Heart-rate zone 1 to 5 by share of the age-predicted maximum (Tanaka), or null without a birth year. */
export function hrZone(bpm: number, S: Maybe<Partial<State>>, now: number = Date.now()): number | null {
  const year = Math.round(Number(S?.birthYear))
  const age = new Date(now).getFullYear() - year
  if (!(bpm > 0) || !(age >= 10 && age <= 100)) return null
  const max = 208 - 0.7 * age
  const p = bpm / max
  return p >= 0.9 ? 5 : p >= 0.8 ? 4 : p >= 0.7 ? 3 : p >= 0.6 ? 2 : p >= 0.5 ? 1 : null
}

/**
 * A rough running kcal for the session so far: the estimate the finished workout gets
 * (activeKcal, the one written to Health Connect), over the time trained.
 * Until a set is done, the time counts at the type the session is planned as, so an hour's walk
 * reads as walking from the first minute (#1368); from then on, at the type the saved estimate
 * takes, so the two agree. Pauses are already out of `start` (workout-pause.ts resumeWorkout), and
 * an open pause stops the clock at `pausedAt`, as elapsedMs does.
 */
export function kcalSoFar(S: Profile, A: Maybe<Active>, now: number = Date.now()): number | null {
  // A session logged after the fact (backfill) or a saved workout being edited starts in the past:
  // the clock since then is not time trained, so there is no running figure to show.
  if (A?.backfill || A?.editingWorkoutId != null) return null
  const start = num(A?.start)
  const trained = elapsedMs(A, now)
  if (!start || !(trained > 0)) return null
  const entries = A?.entries || []
  const started = entries.some(e => (e?.sets || []).some(hasCompletedWork))
  const restType = started ? undefined : plannedType(entries) || 'strength_training'
  const v = activeKcal({ start, end: start + trained, entries }, bodyKgFor(S, A), { restType })
  return v != null && v > 0 ? v : null
}

/** The superset partner(s) of entry `idx`: the others in its unit, by name. */
function partnerOf(A: Active, idx: number): string {
  const unit = supersetUnits(A.entries).find(u => u.includes(idx))
  return unit && unit.length > 1
    ? unit
        .filter(i => i !== idx && !isSkipped(A.entries[i]))
        .map(i => exName(A.entries[i]!))
        .join(' + ')
    : ''
}

/** The exercise after the one of `idx`, by name ('' when it is the last). */
function nextNameOf(A: Active, idx: number): string {
  const units = supersetUnits(A.entries)
  const at = units.findIndex(u => u.includes(idx))
  for (let k = at + 1; k < units.length; k++) {
    const u = units[k]!
    if (u.some(i => hasOpenSets(A.entries[i])))
      return u
        .filter(i => !isSkipped(A.entries[i]))
        .map(i => exName(A.entries[i]!))
        .join(' + ')
  }
  return ''
}

/** The workout screen's quiet record line for a planned set ("2 more reps for a record"), or ''. */
export function recordLine(S: Profile, e: Entry, s: Maybe<SetRow>): string {
  if (!recordHintsOn(S) || !s || s.done || isWarmupRow(s)) return ''
  const cfg = { ...(e.target || {}), id: e.id }
  if (modeOf(cfg) !== 'reps') return ''
  const f = formulaOf(S)
  const base = recordBaseline(sessionHistory(S), e.id, { as: entryDbLoad(e), formula: f })
  const row = s.sides ? (!s.sides.L?.done ? s.sides.L : s.sides.R) : s
  return recordHintText(recordHint({ w: row?.w, r: row?.r }, base, f)) || ''
}

/** The effort label for `v` on the profile's scale: "RIR 2", "RPE 8". */
export function effortText(S: Maybe<State>, v: unknown): string {
  const kind = effortOf(S)
  const scale: keyof typeof EFFORT = kind !== 'none' && EFFORT[kind] ? kind : 'rir'
  const n = num(v)
  return n == null ? EFFORT[scale].hd + ' –' : `${EFFORT[scale].hd} ${fmtNum(n)}`
}

/**
 * The set tiles for set `setIdx` of entry `entryIdx`, only `keys` asked for: `{ k: text }`, with
 * the ones that have nothing to say left out. `opts.hint` the record hint text for this set.
 */
export function setValues(
  S: Profile,
  A: Maybe<Active>,
  entryIdx: number,
  setIdx: number,
  keys: readonly string[] | null | undefined,
  opts: { hint?: string | null } = {}
): TileValues {
  const e = A?.entries?.[entryIdx]
  const s = e?.sets?.[setIdx]
  const out: TileValues = {}
  if (!e || !s || !Array.isArray(keys)) return out
  const cfg = { ...(e.target || {}), id: e.id }
  const c: SetCtx = {
    S,
    A,
    e,
    s,
    cfg,
    mode: safeMode(cfg),
    row: safeViewRow(S, e.id, s),
    warm: !!isWarmupRow(s),
    entryIdx,
    hint: opts.hint
  }
  for (const k of keys as readonly string[]) {
    if (!TILES[k]?.set) continue
    try {
      const v = Object.hasOwn(SET_TILES, k) ? SET_TILES[k]?.(c) : undefined
      if (v === undefined) continue
      const text = clip(v, k === 'notes' ? NOTE_MAX : TEXT_MAX)
      if (text) out[k] = text
    } catch {
      /* one tile that cannot be worked out is left out, never the whole card */
    }
  }
  return out
}

const safeMode = (cfg: ExCfg): string => {
  try {
    return modeOf(cfg)
  } catch {
    return 'reps'
  }
}
const safeViewRow = (S: Profile, id: string, s: SetRow): SetRow => {
  try {
    return viewRow(S, id, s)
  } catch {
    return s
  }
}

interface SetCtx {
  S: Profile
  A: Active
  e: Entry
  s: SetRow
  cfg: ExCfg
  mode: string
  row: SetRow
  warm: boolean
  entryIdx: number
  hint: string | null | undefined
}

// Each set tile's text, undefined when it has nothing to say.
const SET_TILES: Record<string, ((c: SetCtx) => unknown) | undefined> = {
  ex: ({ e }) => exName(e),
  setOf: ({ e, s, warm }) => {
    const work = (e.sets || []).filter(x => !isWarmupRow(x))
    return warm
      ? t('Warm-up') + ' ' + ((e.sets || []).filter(isWarmupRow).indexOf(s) + 1)
      : t('Set {0} of {1}', work.indexOf(s) + 1, work.length)
  },
  target: ({ S, e, row, cfg }) => setLabel(e.id, row, cfg, speedUnitOf(S)) + exUnitTag(S, e.id),
  weight: ({ S, e, row, cfg, mode }) => {
    if (mode !== 'reps') return undefined
    const w = numish(row.w)
    if (isBw(cfg)) return w != null && w > 0 ? `+${fmtNum(w)} ${exUnitOf(S, e.id)}` : t('Body weight')
    return w != null ? `${fmtNum(w)} ${exUnitOf(S, e.id)}` : undefined
  },
  reps: ({ row, mode }) => {
    const r = numish(row.r)
    return mode === 'reps' && r != null ? fmtNum(Math.round(r)) : undefined
  },
  effort: ({ S, s, mode }) =>
    mode !== 'cardio' && effortOf(S) !== 'none' ? effortText(S, s.rir ?? s.rpe ?? null) : undefined,
  warm: ({ warm }) => (warm ? t('Warm-up') : t('Work set')),
  time: ({ row, cfg, mode }) => {
    if (mode === 'time') {
      const sec = numish(row.sec) ?? numish(cfg.sec)
      return sec != null ? `${Math.round(sec)} s` : undefined
    }
    if (mode !== 'cardio') return undefined
    const m = numish(row.min) ?? numish(cfg.min)
    return m != null ? `${fmtNum(m)} min` : undefined
  },
  dist: ({ S, row }) => {
    const km = numish(row.km)
    return km != null && km > 0 ? fmtDist(km, distUnitOf(S)) : undefined
  },
  speed: ({ S, row, mode }) => {
    const v = numish(row.speed)
    return mode === 'cardio' && v != null && v > 0 ? fmtSpeed(v, speedUnitOf(S)) : undefined
  },
  incline: ({ row }) => (hasIncline(row) ? `${fmtNum(Number(row.incline))}%` : undefined),
  level: ({ row }) => (hasLevel(row) ? t('Level {0}', fmtNum(Number(row.level))) : undefined),
  band: ({ S, s, cfg }) => bandsText(S, s, cfg),
  equip: ({ e }) => {
    const eq = EXIDX[e.id]?.eq
    return eq ? t(eq) : undefined
  },
  partner: ({ A, entryIdx }) => partnerOf(A, entryIdx),
  notes: ({ S, e, s }) => s.note || e.note || exNoteFor(S, e.id) || '',
  pr: ({ S, e, s, hint }) => hint ?? recordLine(S, e, s),
  next: ({ A, entryIdx }) => nextNameOf(A, entryIdx)
}

/**
 * The session tiles of `keys`: `{ k: text }`. `ctx` { live (the phone's heart rate), now }.
 * Native ones (the rest, the clock, the time since start, the bar) are drawn by the surface.
 */
export function sessionValues(
  S: Profile,
  A: Maybe<Active>,
  keys: readonly string[] | null | undefined,
  ctx: { live?: LiveHr; now?: number | null } = {}
): TileValues {
  const out: TileValues = {}
  if (!A || !Array.isArray(keys)) return out
  const now = num(ctx.now) || Date.now()
  const put = (k: string, v: unknown) => {
    const c = clip(v)
    if (c) out[k] = c
  }
  let hr: HeartNow | null | undefined
  const c: SessionCtx = { S, A, now, heart: () => (hr === undefined ? (hr = heartNow(A, ctx.live)) : hr) }
  for (const k of keys as readonly string[]) {
    try {
      const v = Object.hasOwn(SESSION_TILES, k) ? SESSION_TILES[k]?.(c) : undefined
      if (v !== undefined) put(k, v)
    } catch {
      /* as above */
    }
  }
  return out
}

interface SessionCtx {
  S: Profile
  A: Active
  now: number
  heart: () => HeartNow | null | undefined
}

// Each session tile's text, undefined when it has nothing to say.
const SESSION_TILES: Record<string, ((c: SessionCtx) => unknown) | undefined> = {
  sets: ({ A }) => {
    let done = 0,
      total = 0
    for (const e of A.entries || [])
      for (const s of liveRows(e)) {
        total++
        if (s?.done) done++
      }
    return `${done}/${total}`
  },
  volume: ({ S, A }) => {
    const v = num(sessionVolume(A, S))
    return v != null && v > 0 ? fmtVol(Math.round(v), S?.unit === 'lb' ? 'lb' : 'kg') : undefined
  },
  hr: ({ heart }) => {
    const h = heart()
    return h ? t('{0} bpm', h.bpm) : undefined
  },
  hrZone: ({ S, now, heart }) => {
    const h = heart()
    const z = h && hrZone(h.bpm, S, now)
    return z ? t('Zone {0}', z) : undefined
  },
  kcal: ({ S, A, now }) => {
    const v = kcalSoFar(S, A, now)
    return v ? `${v} kcal` : undefined
  },
  gym: ({ S }) => (gymsOf(S).length ? gymLabel(activeGym(S)) : undefined),
  workout: ({ A }) => A.name || ''
}

/** The heart rate's source for its icon ('live' headphones or phone, 'watch'), or null. */
export const heartSource = (A: Maybe<Pick<Active, 'entries'>>, live?: LiveHr): 'live' | 'watch' | null =>
  heartNow(A, live)?.src || null
