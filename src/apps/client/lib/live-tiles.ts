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
        .filter(i => i !== idx)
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
    if (u.some(i => (A.entries[i]?.sets || []).some(s => !s?.done)))
      return u.map(i => exName(A.entries[i]!)).join(' + ')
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
  let mode: string = 'reps'
  try {
    mode = modeOf(cfg)
  } catch {
    mode = 'reps'
  }
  const row = (() => {
    try {
      return viewRow(S, e.id, s)
    } catch {
      return s
    }
  })()
  const work = (e.sets || []).filter(x => !isWarmupRow(x))
  const warm = !!isWarmupRow(s)
  const put = (k: string, v: unknown) => {
    const c = clip(v, k === 'notes' ? NOTE_MAX : TEXT_MAX)
    if (c) out[k] = c
  }
  for (const k of keys as readonly string[]) {
    if (!TILES[k]?.set) continue
    try {
      switch (k) {
        case 'ex':
          put(k, exName(e))
          break
        case 'setOf':
          put(
            k,
            warm
              ? t('Warm-up') + ' ' + ((e.sets || []).filter(isWarmupRow).indexOf(s) + 1)
              : t('Set {0} of {1}', work.indexOf(s) + 1, work.length)
          )
          break
        case 'target':
          put(k, setLabel(e.id, row, cfg, speedUnitOf(S)) + exUnitTag(S, e.id))
          break
        case 'weight': {
          if (mode !== 'reps') break
          const w = numish(row.w)
          if (isBw(cfg)) put(k, w != null && w > 0 ? `+${fmtNum(w)} ${exUnitOf(S, e.id)}` : t('Body weight'))
          else if (w != null) put(k, `${fmtNum(w)} ${exUnitOf(S, e.id)}`)
          break
        }
        case 'reps': {
          const r = numish(row.r)
          if (mode === 'reps' && r != null) put(k, fmtNum(Math.round(r)))
          break
        }
        case 'effort':
          if (mode !== 'cardio' && effortOf(S) !== 'none') put(k, effortText(S, s.rir ?? s.rpe ?? null))
          break
        case 'warm':
          put(k, warm ? t('Warm-up') : t('Work set'))
          break
        case 'time': {
          if (mode === 'time') {
            const sec = numish(row.sec) ?? numish(cfg.sec)
            if (sec != null) put(k, `${Math.round(sec)} s`)
          } else if (mode === 'cardio') {
            const m = numish(row.min) ?? numish(cfg.min)
            if (m != null) put(k, `${fmtNum(m)} min`)
          }
          break
        }
        case 'dist': {
          const km = numish(row.km)
          if (km != null && km > 0) put(k, fmtDist(km, distUnitOf(S)))
          break
        }
        case 'speed': {
          const v = numish(row.speed)
          if (mode === 'cardio' && v != null && v > 0) put(k, fmtSpeed(v, speedUnitOf(S)))
          break
        }
        case 'incline':
          if (hasIncline(row)) put(k, `${fmtNum(Number(row.incline))}%`)
          break
        case 'level':
          if (hasLevel(row)) put(k, t('Level {0}', fmtNum(Number(row.level))))
          break
        case 'band':
          put(k, bandsText(S, s, cfg))
          break
        case 'equip': {
          const eq = EXIDX[e.id]?.eq
          if (eq) put(k, t(eq))
          break
        }
        case 'partner':
          put(k, partnerOf(A, entryIdx))
          break
        case 'notes':
          put(k, s.note || e.note || exNoteFor(S, e.id) || '')
          break
        case 'pr':
          put(k, opts.hint ?? recordLine(S, e, s))
          break
        case 'next':
          put(k, nextNameOf(A, entryIdx))
          break
        default:
          break
      }
    } catch {
      /* one tile that cannot be worked out is left out, never the whole card */
    }
  }
  return out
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
  const heart = () => (hr === undefined ? (hr = heartNow(A, ctx.live)) : hr)
  for (const k of keys as readonly string[]) {
    try {
      switch (k) {
        case 'sets': {
          let done = 0,
            total = 0
          for (const e of A.entries || [])
            for (const s of e?.sets || []) {
              total++
              if (s?.done) done++
            }
          put(k, `${done}/${total}`)
          break
        }
        case 'volume': {
          const v = num(sessionVolume(A, S))
          if (v != null && v > 0) put(k, fmtVol(Math.round(v), S?.unit === 'lb' ? 'lb' : 'kg'))
          break
        }
        case 'hr': {
          const h = heart()
          if (h) put(k, t('{0} bpm', h.bpm))
          break
        }
        case 'hrZone': {
          const h = heart()
          const z = h && hrZone(h.bpm, S, now)
          if (z) put(k, t('Zone {0}', z))
          break
        }
        case 'kcal': {
          const v = kcalSoFar(S, A, now)
          if (v) put(k, `${v} kcal`)
          break
        }
        case 'gym': {
          if (gymsOf(S).length) put(k, gymLabel(activeGym(S)))
          break
        }
        case 'workout':
          put(k, A.name || '')
          break
        default:
          break
      }
    } catch {
      /* as above */
    }
  }
  return out
}

/** The heart rate's source for its icon ('live' headphones or phone, 'watch'), or null. */
export const heartSource = (A: Maybe<Pick<Active, 'entries'>>, live?: LiveHr): 'live' | 'watch' | null =>
  heartNow(A, live)?.src || null
