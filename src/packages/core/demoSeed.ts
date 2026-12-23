// The example profile behind the demo build (see demo.ts). Imported dynamically, so it stays
// out of the bundle self-hosters ship.
import { uid } from './format.ts'
import { modeOf } from './history.ts'
import { measurementsWithIds } from './reading-ids.ts'
import { daysFrom, readingRecords } from './weigh-ins.ts'
import { emptyMeasurement, type MeasurementEntry } from './measurements.ts'
import type { BodyCompRecord, Entry, Routine, SetRow, State, Weighin, Workout } from './model.ts'
import { addDays, DAY_MS, daysBetween, eachDay, instantAt, startOfWeek, today, weekdayOf } from './time.ts'

// The three routines the demo trains on, push, pull and legs: [id, sets, reps] per exercise.
const PPL: [string, string, [string, number, number][]][] = [
  [
    'Push Day',
    'barbell',
    [
      ['0025', 4, 8],
      ['0047', 3, 10],
      ['0426', 3, 10],
      ['0334', 3, 12],
      ['0241', 3, 12],
      ['0251', 3, 10]
    ]
  ],
  [
    'Pull Day',
    'pullup',
    [
      ['2330', 4, 10],
      ['0027', 4, 8],
      ['1323', 3, 10],
      ['0031', 3, 10],
      ['0313', 3, 12]
    ]
  ],
  [
    'Leg Day',
    'legs',
    [
      ['0043', 4, 8],
      ['0085', 3, 10],
      ['0739', 3, 12],
      ['0585', 3, 12],
      ['0586', 3, 12],
      ['0605', 4, 15]
    ]
  ]
]
const demoRoutines = (): Routine[] =>
  PPL.map(([name, emoji, list]) => ({
    id: uid(),
    name,
    emoji,
    ex: list.map(([id, sets, reps]) => ({ id, sets, reps, weight: 0 }))
  }))

// Starting weight and weekly increment per exercise of those routines (kg).
// Chest dips are body-weight only here, so they log reps at 0 added weight.
const PROG: Record<string, [number, number] | undefined> = {
  '0025': [60, 1.25],
  '0047': [45, 1],
  '0426': [20, 0.5],
  '0334': [10, 0.25],
  '0241': [25, 0.75],
  '0251': [0, 0],
  '2330': [50, 1.25],
  '0027': [50, 1],
  '1323': [45, 1],
  '0031': [30, 0.5],
  '0313': [12, 0.3],
  '0043': [70, 1.5],
  '0085': [60, 1.25],
  '0739': [120, 3],
  '0585': [45, 1],
  '0586': [40, 1],
  '0605': [60, 1.5]
}
const WEEKS = 12 // how much history to fabricate
const BW_FROM = 82.4,
  BW_TO = 78.3 // body-weight trend across those weeks
const TARGET_W = 77

// --- Effort -----------------------------------------------------------------------------
// The demo has to show the effort stats, not just the volume ones, so the history carries
// ratings. Flat ratings would draw a flat trend and prove nothing, so this fabricates the
// shape the charts exist to make visible: a block grinding toward failure, a deload jumping
// back off it, another block going a little deeper than the first.
const DELOAD_WEEK = 5
// Reps left in the tank the block is aiming for, by week.
const weekTarget = (wk: number): number =>
  wk === DELOAD_WEEK ? 4.5 : wk < DELOAD_WEEK ? 2.8 - wk * 0.3 : 2.6 - (wk - DELOAD_WEEK - 1) * 0.26
// Leg day is trained further from failure than the upper body — deliberate, so the muscle
// map's "hard sets" mode shows a different picture from its all-sets mode.
const EASY = new Set(['0043', '0085', '0739', '0585', '0586'])
// One exercise nobody ever rates: partial coverage is the normal case (rating is optional and
// off by default), and it shows the per-exercise Effort toggle correctly staying away.
const NEVER_RATED = '0605'
const UNRATED = 0.1 // …plus this share of the remaining sets, at random
// The first weeks are logged in RPE, as if they came out of another app before the profile
// switched to RIR. A set is never rewritten (see history.ts), so the stats have to average a
// mixed history as one series — the demo should be showing that, not hiding it.
const RPE_UNTIL = 3
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))

// Deterministic PRNG — the demo should look the same on every visit and in screenshots.
function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const round = (w: number, step: number): number => Math.round(w / step) * step
const at = (day: string, h: number, m: number): number =>
  instantAt(day, String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0'))
// Weeks counted from Monday to Monday. The effort trend is plotted per calendar week, so the training block
// has to run on calendar weeks too — a deload counted off the first day of the history would
// straddle two points and average itself away in both.
const weeksSince = (from: string, day: string): number => daysBetween(startOfWeek(from), startOfWeek(day)) / 7

// A full example profile: 12 weeks of Mon/Wed/Fri sessions on those routines, with linear
// progression, the odd missed session, twice-weekly weigh-ins trending toward the goal, and
// per-set effort ratings on most (not all) of it.
/** The demo profile: what buildDemoState fills in. */
// The sets of one demo exercise: the last set is where reps usually start slipping, and the
// effort follows the block's target. `rnd` is drawn in a fixed order, so the demo stays the same.
function demoSets(
  rnd: () => number,
  cfg: { id: string; sets?: number; reps?: number },
  exIdx: number,
  w: number,
  rir0: number,
  scale: 'rpe' | 'rir',
  rateable: boolean
): SetRow[] {
  const sets: SetRow[] = []
  const nSets = cfg.sets ?? 0,
    reps = cfg.reps ?? 0
  for (let i = 0; i < nSets; i++) {
    // last set is where reps usually start slipping
    const drop = i === nSets - 1 && rnd() < 0.55 ? (rnd() < 0.4 ? 2 : 1) : 0
    const s: SetRow = { w, r: Math.max(4, reps - drop), done: true }
    const rir = clamp(
      round(
        rir0 +
          (nSets - 1 - i) * 0.6 - // a first set sits further from failure than a last
          exIdx * 0.12 + // …and fatigue accumulates across the session
          (EASY.has(cfg.id) ? 1.2 : 0) -
          (drop ? 0.5 : 0) + // reps slipping is the set that ran out of room
          (rnd() - 0.5),
        0.5
      ),
      0,
      6
    )
    if (rateable && rnd() > UNRATED) {
      // RPE's floor of 6 is a convention about which sets are worth rating, so an easy
      // set logged in RPE genuinely loses the distance it was from failure.
      if (scale === 'rpe') s.rpe = clamp(10 - rir, 6, 10)
      else s.rir = rir
    }
    sets.push(s)
  }
  return sets
}

export type DemoState = Pick<State, 'routines' | 'week' | 'dayPlan' | 'workouts' | 'bodyweight' | 'exWeights'> & {
  measurements: MeasurementEntry[]
  bodyComp: Record<string, BodyCompRecord>
  targetW: number
  effort: 'rir'
}
export function buildDemoState(): DemoState {
  const rnd = rng(20260723)
  // Measurements draw from their own stream. They are logged on a different cadence than the
  // training they sit next to, so taking them from `rnd` would slide every later draw along —
  // the weigh-in jitter, the missed-session roll, the rep drop-offs, the session start times —
  // and silently rewrite the demo history that mcp/test/tools.test.js pins exact values against.
  // Anything added here later wants its own generator too, not a share of this one.
  const mrnd = rng(20260724)
  const [push, pull, legs] = demoRoutines() as [Routine, Routine, Routine]
  const byWeekday: Partial<Record<number, Routine>> = { 1: push, 3: pull, 5: legs }

  const nowH = new Date().getHours()
  const tIso = today()
  const start = addDays(tIso, -WEEKS * 7)

  const workouts: Workout[] = []
  const bodyweight: Weighin[] = []
  const measurements: MeasurementEntry[] = []
  // What a smart scale saved to Health Connect with the weigh-ins (lib/health-read.ts addBodyComp).
  const bodyComp: Record<string, BodyCompRecord> = {}
  const exWeights: Record<string, { w: number; d: string }> = {}
  const best: Record<string, number> = {}

  for (const iso of eachDay(start, tIso)) {
    const weekday = weekdayOf(iso)
    const weekIdx = Math.floor(daysBetween(start, iso) / 7)
    const p = Math.min(1, weekIdx / WEEKS)

    // weigh-ins: Monday and Thursday mornings
    if (weekday === 1 || weekday === 4) {
      const w = BW_FROM + (BW_TO - BW_FROM) * p + (rnd() - 0.5) * 0.7
      bodyweight.push({ d: iso, w: Math.round(w * 10) / 10, t: at(iso, 7, 30) })
      const tt = at(iso, 7, 30)
      bodyComp['bdemo-fat-' + iso] = {
        k: 'fat',
        t: tt,
        v: Math.round((20.6 - p * 3.8 + Math.sin(tt / DAY_MS) * 0.2) * 10) / 10,
        src: 'hc',
        _ts: tt
      }
      bodyComp['bdemo-lean-' + iso] = {
        k: 'lean',
        t: tt,
        v: Math.round(w * (0.794 + p * 0.038) * 10) / 10,
        src: 'hc',
        _ts: tt
      }
    }

    // A fortnightly tape check gives every measurement chart enough points to be useful in
    // the public demo. The asymmetry is intentional and small — real bodies are not mirrored.
    if (weekday === 0 && weekIdx % 2 === 0) {
      const e = emptyMeasurement(iso)
      e.t = at(iso, 8, 10)
      e.neck = Math.round((39.8 - p * 0.8 + (mrnd() - 0.5) * 0.2) * 10) / 10
      e.shoulders = Math.round((119.5 + p * 1.6 + (mrnd() - 0.5) * 0.4) * 10) / 10
      e.chest = Math.round((103 - p * 1.4 + (mrnd() - 0.5) * 0.3) * 10) / 10
      e.waist = Math.round((89 - p * 7.2 + (mrnd() - 0.5) * 0.5) * 10) / 10
      e.hips = Math.round((101 - p * 3.1 + (mrnd() - 0.5) * 0.3) * 10) / 10
      e.upperArmLeft = Math.round((35.2 + p * 0.9 + (mrnd() - 0.5) * 0.2) * 10) / 10
      e.upperArmRight = Math.round((35.5 + p * 0.9 + (mrnd() - 0.5) * 0.2) * 10) / 10
      e.forearmLeft = Math.round((28.6 + p * 0.4) * 10) / 10
      e.forearmRight = Math.round((28.9 + p * 0.4) * 10) / 10
      e.thighLeft = Math.round((58.1 + p * 0.5) * 10) / 10
      e.thighRight = Math.round((58.5 + p * 0.5) * 10) / 10
      e.calfLeft = Math.round((38.2 + p * 0.3) * 10) / 10
      e.calfRight = Math.round((38.5 + p * 0.3) * 10) / 10
      e.bodyFat = Math.round((20.4 - p * 3.8 + (mrnd() - 0.5) * 0.3) * 10) / 10
      measurements.push(e)
    }

    const routine = byWeekday[weekday]
    if (!routine) continue
    if (rnd() < 0.09) continue // life happens — a few missed sessions
    if (iso === tIso && nowH < 18) continue // leave today's session to try out, unless it's already evening

    const prs: string[] = []
    const blockWk = weeksSince(start, iso)
    const rir0 = weekTarget(blockWk)
    const scale = blockWk < RPE_UNTIL ? 'rpe' : 'rir'
    const entries: Entry[] = routine.ex.map((cfg, exIdx) => {
      const [base, inc] = PROG[cfg.id] || [20, 0.5]
      const step = base >= 40 ? 2.5 : 1.25
      // The deload pulls the weight back too — effort dropping on its own would look like the
      // same session suddenly got easy.
      const back = blockWk === DELOAD_WEEK ? 0.88 : 1
      const w = base ? Math.max(step, round((base + inc * weekIdx) * back, step)) : 0
      const rateable = modeOf(cfg) === 'reps' && cfg.id !== NEVER_RATED
      const sets = demoSets(rnd, cfg, exIdx, w, rir0, scale, rateable)
      if (w > (best[cfg.id] || 0)) {
        best[cfg.id] = w
        prs.push(cfg.id)
      }
      exWeights[cfg.id] = { w: Math.max(w, exWeights[cfg.id]?.w || 0), d: iso }
      return { id: cfg.id, sets, topW: w || null }
    })

    const bw = bodyweight[bodyweight.length - 1]?.w ?? BW_FROM
    const startMs = at(iso, 18, 5 + Math.floor(rnd() * 25))
    const w: Workout = {
      id: uid(),
      d: iso,
      start: startMs,
      end: startMs + (46 + Math.floor(rnd() * 26)) * 60000,
      routineId: routine.id,
      name: routine.name,
      bw,
      entries,
      prs: weekIdx === 0 ? [] : prs // the very first session isn't a PR party
    }
    w.vol = entries.reduce((v, e) => v + e.sets.reduce((n, s) => n + (s.w ?? 0) * (s.r ?? 0), 0), 0)
    workouts.push(w)
  }

  // A visitor should always have something to press "Start" on, so if they land on a rest day
  // the next routine in the rotation is moved onto today — which also shows off rescheduling.
  const dayPlan: Record<string, string> = {}
  if (!byWeekday[weekdayOf(tIso)] && !workouts.some(w => w.d === tIso)) {
    const order = [push, pull, legs]
    const lastName = workouts.length ? workouts[workouts.length - 1]?.name : legs.name
    dayPlan[tIso] = (order[(order.findIndex(r => r.name === lastName) + 1) % order.length] as Routine).id
  }

  return {
    routines: [push, pull, legs],
    week: { 1: push.id, 3: pull.id, 5: legs.id },
    dayPlan,
    workouts,
    bodyweight: daysFrom(readingRecords(bodyweight), 'first'),
    measurements: [...measurementsWithIds(measurements)],
    exWeights,
    bodyComp,
    targetW: TARGET_W,
    // The history is rated, so the demo turns the column on and the stats get a scale to
    // label their aggregates with instead of guessing one (see displayScale).
    effort: 'rir'
  }
}
