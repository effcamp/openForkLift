// Tap muscles, get a session (1.4.5, gm-builder). Pure: the muscles you picked on the body map
// (lib/muscle-filter.ts terms), how long you have, and the profile decide; the same inputs and the
// same `seed` always give the same session, and Shuffle is just another seed.
//
// WHAT IT READS
//   equipment  the active gym or equipment profile, the bench (flat/adjustable/none), "I own no
//              dumbbells", the gym's machines and your own kit tags, all through lib/equipment.ts
//              exAvailable, the same filter the library uses
//   recovery   lib/recovery.ts fatigueOf: a picked muscle still above FATIGUE_RECOVERING_BELOW is
//              left out and said so; if every picked muscle is tired, they stay and a line says so
//   history    exercises you logged come first (how often, and not the very same as two days
//              ago), your favourites before them, then the everyday staples (core/exercises.ts)
//   sets/reps  a compound lift 3 × 8, isolation work 3 × 12, resting as Settings says, a hold
//              3 × 30 s; the count of exercises grows until the estimate fills the minutes asked
//
// WHAT IT GIVES BACK
//   { picks: [{ id, cfg, muscles, why: [[key, ...args]], compound }], minutes, tired, allTired,
//     profileName, muscles }
// `why` entries are i18n keys with their arguments, so the sheet says "You did it 6 times", "One
// of your favourites", "Fits Home gym" (components/SessionBuilder.tsx).
// `cfg` is a routine entry ({ id, sets, reps | sec, weight, mode, restSec }), so the session can
// be started at once or saved as a routine.
import { visibleExercises } from '@forklift/core/exercise-hiding'
import {
  everydayScore,
  isClassicEx,
  isCardio,
  isHold,
  isBodyweightEq,
  isLoadedEq,
  isCustomEx
} from '@forklift/core/exercises'
import { musclesOf, MUSCLE_NAME } from '@forklift/core/muscles'
import { shownMuscles } from './muscle-filter.ts'
import { activeProfile, exAvailable } from './equipment.ts'
import { fatigueOf, LB_TO_KG } from './recovery.ts'
import { FATIGUE_RECOVERING_BELOW } from './recovery-view.ts'
import { favIds } from './favourites.ts'
import { defaultConfig, lastBW } from '@forklift/core/history'
import { plannedSetsOf } from '@forklift/core/effort-target'
import { isoOf } from '@forklift/core/format'
import { addDays } from '@forklift/core/time'
import { activityStimuli } from './activities.ts'
import { sessionMinutes } from './time-left.ts'
import type { PerMuscle } from '@forklift/core/muscles'
import type { Entry, Exercise, ExCfg, Routine, State } from '@forklift/core/model'

type Profile = Partial<State> | null | undefined
/** A routine entry as the builder sets it up. */
export type PickConfig = ExCfg & { id: string; sets: number }
/** One exercise the builder picked, and why: i18n keys with their arguments. */
export interface SessionPick {
  id: string
  cfg: PickConfig
  muscles: string[]
  compound: boolean
  why: [string, ...(string | number)[]][]
}
export interface BuiltSession {
  picks: SessionPick[]
  minutes: number
  muscles: string[]
  tired: string[]
  allTired: boolean
  profileName: string | null
}
export interface BuildOptions {
  terms?: readonly string[]
  minutes?: number
  seed?: number
  now?: number
  today?: string | null
  exclude?: readonly string[]
}
interface Candidate {
  e: Exercise
  w: PerMuscle
  main: string[]
  score: number
  n: number
  compound: boolean
}

export const DURATIONS: readonly number[] = [20, 40, 60]
export const MAX_PICKS = 9

// Not working sets: stretches, mobility, drills and the catalogue's "form check" clips.
const NOT_A_LIFT =
  /stretch|mobility|mobilization|\bpose\b|toe touch|\broll(er)?\b|circles|warm-?up|form check|massage|release|isometric squeeze|breathing/i
const OK_CAT = new Set(['strength', 'calisthenics', 'isometric'])
// A hold is only offered for the core, where a plank is a fine pick; elsewhere it is filler.
const CORE = new Set(['abs', 'obliques'])

// A tiny seeded generator (xorshift), so a shuffle is reproducible.
function rng(seed: unknown): () => number {
  let x = Number(seed) >>> 0 || 0x9e3779b9
  return () => {
    x ^= x << 13
    x >>>= 0
    x ^= x >>> 17
    x ^= x << 5
    x >>>= 0
    return x / 4294967296
  }
}

// Name words that are not the movement, so "barbell bench press" and "dumbbell bench press" read
// as one movement and a session never gets both.
const KIT =
  /\b(barbell|dumbbells?|cable|lever(age)?|machine|smith|band|kettlebell|ez|body ?weight|weighted|sled|assisted|seated|standing|lying|close[- ]grip|wide[- ]grip|v\.? ?\d|\(.*?\))\b/gi
const movementOf = (e: { n?: unknown } | null | undefined): string =>
  String(e?.n || '')
    .toLowerCase()
    .replace(KIT, ' ')
    .replace(/\s+/g, ' ')
    .trim()

/** How often each exercise was logged, and the last day it was. */
function historyOf(S: Profile): {
  count: Record<string, number | undefined>
  last: Record<string, string | undefined>
} {
  const count: Record<string, number | undefined> = {},
    last: Record<string, string | undefined> = {}
  for (const w of Array.isArray(S?.workouts) ? S.workouts : []) {
    for (const e of w?.entries || []) {
      if (!e?.id || !(e.sets || []).some(s => s?.done)) continue
      count[e.id] = (count[e.id] || 0) + 1
      const prev = last[e.id]
      if (!prev || w.d > prev) last[e.id] = w.d
    }
  }
  return { count, last }
}

// Muscles a group stands for but that do not get a slot of their own when only the group was
// tapped ("Legs" is squats, hinges and calves, not a hip-flexor drill). Tapped by name, they do.
const MINOR = new Set(['hip-flexors', 'tibialis', 'adductors', 'serratus', 'forearm'])
// The big multi-joint movements, by name: they go first, take longer rests and fewer reps.
const COMPOUND =
  /press|row\b|rows\b|squat|deadlift|lunge|pull-?ups?|chin-?ups?|\bdips?\b|thrust|clean|snatch|push-?ups?|pulldown|step-?up|good morning|swing/i
// Variants the catalogue keeps for completeness: a second take ("v. 2"), one on a ball, a single
// arm of a lift that has a two-arm version. Fine when you logged them, a step back otherwise.
const ODD =
  /\bv\. ?\d|\bpov\b|side lying|exercise ball|stability ball|swiss ball|bosu|\bone arm\b|\bsingle arm\b|palm up|palm down|iron cross|on knees|\(male\)|kneeling/i
const NEEDS_BALL = /exercise ball|stability ball|swiss ball|bosu/i
// At most this many exercises with the same main muscle; past it, sets go up instead. A big
// muscle gets three, a small one two, and a muscle tapped on its own four.
const BIG = new Set(['chest', 'lats', 'upper-back', 'quadriceps', 'gluteal', 'hamstring'])
export const capOf = (m: string, alone: boolean): number => (alone ? 4 : BIG.has(m) ? 3 : 2)

/** The muscles the session is for: the filter's, minus the tired ones (unless that is all of them). */
export function targetMuscles(
  terms: readonly string[] | null | undefined,
  fatigue: Record<string, number | undefined> = {}
): { muscles: string[]; tired: string[]; fresh: string[]; allTired: boolean } {
  const named = new Set((terms || []).filter(x => typeof x === 'string' && !x.startsWith('group:')))
  const muscles = shownMuscles(terms as string[]).filter(m => named.has(m) || !MINOR.has(m))
  const tired = muscles.filter(m => (fatigue[m] || 0) >= FATIGUE_RECOVERING_BELOW)
  const fresh = muscles.filter(m => !tired.includes(m))
  return { muscles, tired, fresh: fresh.length ? fresh : muscles, allTired: muscles.length > 0 && !fresh.length }
}

/** The routine entry a pick starts with: compound, isolation or a hold. */
export function pickConfig(S: Profile, e: Exercise, compound: boolean): PickConfig {
  if (isHold(e)) return { ...defaultConfig(e.id, 'time'), id: e.id, sets: 3, sec: 30, restSec: 60 }
  const base = { ...defaultConfig(e.id, 'reps'), id: e.id }
  const loaded = isLoadedEq(e)
  const reps = compound && loaded ? 8 : isBodyweightEq(e) ? 10 : 12
  return { ...base, sets: 3, reps }
}

/** The minutes the session takes, by the app's one estimate (core/time-left.ts). */
export const minutesOf = (S: Profile, cfgs: readonly PickConfig[]): number => sessionMinutes(S ?? {}, cfgs.map(entryOf))

// A pick as a session would open with it.
const entryOf = (cfg: PickConfig): Entry => ({
  id: cfg.id,
  target: cfg,
  sets: Array.from({ length: plannedSetsOf(cfg) }, () => (cfg.mode === 'time' ? { sec: cfg.sec } : { r: cfg.reps }))
})

/**
 * The session for `terms` in about `minutes`. `seed` shuffles among close calls; `now` and
 * `today` keep it pure for tests. `exclude` holds ids to leave out (a pick swapped away).
 */
// Every exercise that can be done here and is a real working set for at least one target muscle,
// best first.
function poolOf(S: Partial<State>, ctx: PoolCtx, skip: Set<string>): Candidate[] {
  const pool: Candidate[] = []
  for (const e of visibleExercises(S)) {
    if (!e || skip.has(e.id) || isCardio(e) || !exAvailable(S, e)) continue
    const c = candidateOf(e, ctx)
    if (c) pool.push(c)
  }
  pool.sort((a, b) => b.score - a.score || (a.e.id < b.e.id ? -1 : 1))
  return pool
}

export function buildSession(
  S: Partial<State>,
  { terms = [], minutes = 40, seed = 1, now = Date.now(), today = null, exclude = [] }: BuildOptions = {}
): BuiltSession {
  const { muscles, tired, fresh, allTired } = targetMuscles(terms, fatigueNow(S, now))
  const profile = activeProfile(S)
  const out: BuiltSession = {
    picks: [],
    minutes: 0,
    muscles,
    tired: allTired ? [] : tired,
    allTired,
    profileName: profile?.name || null
  }
  if (!fresh.length) return out
  // The local day of `now`: its UTC date is already tomorrow on an evening west of Greenwich (#92).
  const day = today || isoOf(new Date(now))
  const { count, last } = historyOf(S)
  const eq = profile ? (profile.equipment ?? []) : []
  const ctx: PoolCtx = {
    S,
    fresh,
    count,
    last,
    recentCut: addDays(day, -2),
    favs: new Set(favIds(S)),
    tiredSet: new Set(allTired ? [] : tired),
    eq,
    hasProfile: !!profile,
    hasBall: eq.includes('stability ball') || eq.includes('bosu ball'),
    rand: rng(seed)
  }
  const pool = poolOf(S, ctx, new Set(exclude))

  const picks = pickRounds(S, pool, fresh, minutes, ctx.favs)
  addSets(S, picks, minutes)
  // Big lifts first, then the rest in the order they were picked.
  picks.sort((a, b) => Number(b.compound) - Number(a.compound))
  out.picks = picks
  out.minutes = minutesOf(
    S,
    picks.map(p => p.cfg)
  )
  return out
}

// How tired each muscle is now, by the training alone (the daily check-in changes no session); nothing when the history
// cannot be read.
function fatigueNow(S: Partial<State>, now: number): Record<string, number | undefined> {
  const bw = S && Array.isArray(S.bodyweight) ? lastBW(S) : null
  const bodyweightKg = bw?.w != null && bw.w > 0 ? (S?.unit === 'lb' ? bw.w * LB_TO_KG : bw.w) : undefined
  try {
    return fatigueOf(S?.workouts || [], now, { bodyweightKg, unit: S?.unit, activities: activityStimuli(S, now) }) || {}
  } catch {
    return {}
  }
}

interface PoolCtx {
  S: Partial<State>
  fresh: string[]
  count: Record<string, number | undefined>
  last: Record<string, string | undefined>
  recentCut: string
  favs: Set<string>
  tiredSet: Set<string>
  eq: readonly string[]
  hasProfile: boolean
  hasBall: boolean
  rand: () => number
}

// Whether a catalogue exercise is one the builder offers here: a real lift, with the kit it needs.
// Your own exercises, and the ones you have logged, always stay.
function offered(e: Exercise, n: number, ctx: PoolCtx): boolean {
  const name = e.n || ''
  if (!e.cat || !OK_CAT.has(e.cat) || NOT_A_LIFT.test(name) || /female/i.test(name)) return false
  if (!n && !ctx.hasBall && NEEDS_BALL.test(name)) return false
  // Dips need bars, which no profile can tick yet (the pull-up bar's tower usually has them):
  // without one, only the bench, chair and floor kinds. Your own logged dips always stay.
  return !(
    !n &&
    ctx.hasProfile &&
    !ctx.eq.includes('pull-up bar') &&
    /\bdips?\b/i.test(name) &&
    !/bench|chair|floor/i.test(name)
  )
}

// An exercise as a candidate for the target muscles, scored, or null when it is not one.
function candidateOf(e: Exercise, ctx: PoolCtx): Candidate | null {
  const custom = isCustomEx(e)
  const n = ctx.count[e.id] || 0
  const name = e.n || ''
  if (!custom && !offered(e, n, ctx)) return null
  const w = musclesOf(e)
  const main = ctx.fresh.filter(m => (w[m] ?? 0) >= 1)
  if (!main.length) return null
  if (isHold(e) && !main.some(m => CORE.has(m))) return null
  // A tired main muscle is out (unless every picked muscle is tired); a tired helper costs a bit.
  if (Object.entries(w).some(([m, v]) => v >= 1 && ctx.tiredSet.has(m))) return null
  const helpers = Object.entries(w).filter(([m, v]) => v > 0 && v < 1 && ctx.tiredSet.has(m)).length
  const lastDay = ctx.last[e.id]
  const recent = !!lastDay && lastDay >= ctx.recentCut
  const familiar = everydayScore(e) + (isClassicEx(e) ? 3 : -4) - (ODD.test(name) ? 6 : 0)
  // What you already do leads: anything logged beats an unfamiliar staple, more often more so.
  const score =
    (ctx.favs.has(e.id) ? 14 : 0) +
    (n ? 18 + Math.min(6, n) * 3 : 0) +
    familiar * (n ? 0.8 : 1.6) +
    (custom ? 4 : 0) +
    (main.length - 1) * 2 -
    helpers * 3 -
    (recent ? 5 : 0) +
    ctx.rand() * 4
  return { e, w, main, score, n, compound: COMPOUND.test(name) || main.length >= 2 }
}

// Round-robin over the muscles: each turn the muscle with the fewest picks so far takes its best
// candidate whose movement is not in the session yet. A muscle at its cap (capOf) is done.
function pickRounds(
  S: Partial<State>,
  pool: Candidate[],
  fresh: string[],
  minutes: number,
  favs: Set<string>
): SessionPick[] {
  const taken = new Set<string>(),
    moves = new Set<string>()
  const hits: Record<string, number> = Object.fromEntries(fresh.map(m => [m, 0]))
  const cap = (m: string): number => capOf(m, fresh.length === 1)
  const picks: SessionPick[] = []
  const time = (extra: PickConfig[] = []): number => minutesOf(S, [...picks.map(p => p.cfg), ...extra])
  for (let guard = 0; guard < 40 && picks.length < MAX_PICKS; guard++) {
    if (picks.length && time() >= minutes - 3) break
    const open = fresh.filter(m => (hits[m] as number) < cap(m))
    if (!open.length) break
    // Every open muscle has its count; open has at least one.
    const m = [...open].sort(
      (a, b) => (hits[a] as number) - (hits[b] as number) || fresh.indexOf(a) - fresh.indexOf(b)
    )[0] as string
    const c = pool.find(p => !taken.has(p.e.id) && !moves.has(movementOf(p.e)) && p.main.includes(m))
    if (!c) {
      hits[m] = cap(m)
      continue
    }
    const cfg = pickConfig(S, c.e, c.compound)
    // Past the time asked for by more than a few minutes: that one stays out.
    if (picks.length >= 2 && time([cfg]) > minutes + 5) break
    taken.add(c.e.id)
    moves.add(movementOf(c.e))
    for (const mm of c.main) hits[mm] = (hits[mm] || 0) + 1
    picks.push({ id: c.e.id, cfg, muscles: c.main, compound: c.compound, why: whyOf(c, favs) })
  }
  return picks
}

function whyOf(c: Candidate, favs: Set<string>): SessionPick['why'] {
  const why: SessionPick['why'] = []
  if (favs.has(c.e.id)) why.push(['One of your favourites'])
  if (c.n) why.push(c.n === 1 ? ['You did it once'] : ['You did it {0} times', c.n])
  else if (everydayScore(c.e) >= 8) {
    // A candidate has at least one main muscle.
    const first = c.main[0] as string
    why.push(['A classic for {0}', MUSCLE_NAME[first] || first])
  }
  return why
}

// Time left over with every muscle covered: a set more (4, then 5 on the big lifts), the big lifts first.
function addSets(S: Partial<State>, picks: SessionPick[], minutes: number) {
  const time = (): number =>
    minutesOf(
      S,
      picks.map(p => p.cfg)
    )
  for (let round = 0; round < 2 && picks.length; round++) {
    for (const p of [...picks].sort((a, b) => Number(b.compound) - Number(a.compound))) {
      if (time() >= minutes - 3) break
      if (p.cfg.sets >= (p.compound ? 5 : 4)) continue
      const more = { ...p.cfg, sets: p.cfg.sets + 1 }
      if (
        minutesOf(
          S,
          picks.map(x => (x === p ? more : x.cfg))
        ) >
        minutes + 3
      )
        continue
      p.cfg = more
    }
  }
}

/** One pick swapped for the next best that is not in the session (`seed` varies the choice). */
export function swapPick(
  S: Partial<State>,
  session: BuiltSession,
  index: number,
  opts: BuildOptions = {}
): BuiltSession {
  const was = session.picks[index]
  if (!was) return session
  const keep = session.picks.filter((_, i) => i !== index).map(p => p.id)
  // The same muscles the swapped pick was there for, so the session keeps its shape.
  const alt = buildSession(S, {
    ...opts,
    terms: was.muscles,
    exclude: [...(opts.exclude || []), ...keep, was.id],
    minutes: 1
  })
  const p0 = alt.picks[0]
  if (!p0) return session
  // It takes over the sets the session gave the one it replaces.
  const p = { ...p0, cfg: { ...p0.cfg, sets: was.cfg.sets } }
  const picks = session.picks.map((x, i) => (i === index ? p : x))
  return {
    ...session,
    picks,
    minutes: minutesOf(
      S,
      picks.map(x => x.cfg)
    )
  }
}

/** A routine made of the session: the picks' entries, a name from the muscles. */
export function sessionRoutine(
  session: BuiltSession,
  { id, name, emoji = 'figureStrength' }: { id: string; name: string; emoji?: string }
): Routine {
  return { id, name, emoji, ex: session.picks.map(p => ({ ...p.cfg })) }
}
