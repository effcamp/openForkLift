// Workouts of people who don't exist, tick by tick, to try the time left on (time-left.test.ts). How long
// everything takes is drawn at random around each one's habits, with the odd chat, and has nothing of the
// estimate's own numbers in it.
import type { Entry, Workout } from '../../model.ts'
import { addDays, instantAt } from '../../time.ts'

interface Habits {
  /** The rest they take, as a share of the one planned, and how much it varies. */
  rest: number
  spread: number
  /** Getting to the next exercise, in seconds. */
  setup: number
  repSec: number
  /** Ticks both exercises of a superset at the end of the round. */
  together?: boolean
}
export const TRAINEES = {
  'by the timer': { rest: 1.05, spread: 0.12, setup: 120, repSec: 3 },
  quick: { rest: 0.65, spread: 0.2, setup: 70, repSec: 2.5 },
  slow: { rest: 1.6, spread: 0.3, setup: 240, repSec: 4 },
  'by the round': { rest: 1.2, spread: 0.2, setup: 150, repSec: 3, together: true }
} satisfies Record<string, Habits>

// Exercise, warm-ups, work sets, reps, planned rest, superset.
type Plan = readonly [id: string, warm: number, sets: number, reps: number, rest: number, sg?: string]
const ROUTINES: readonly (readonly Plan[])[] = [
  [
    ['0043', 3, 4, 5, 180],
    ['0739', 0, 3, 10, 120],
    ['0585', 0, 3, 12, 90, 'a'],
    ['0586', 0, 3, 12, 90, 'a'],
    ['0605', 0, 3, 15, 60]
  ],
  [
    ['0025', 2, 4, 6, 180],
    ['0027', 1, 4, 8, 120],
    ['0314', 0, 3, 10, 90],
    ['0294', 0, 3, 12, 60, 'a'],
    ['0241', 0, 3, 12, 60, 'a']
  ]
]

function rng(seed: number): () => number {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let x = Math.imul(a ^ (a >>> 15), 1 | a)
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x
    return ((x ^ (x >>> 14)) >>> 0) / 4_294_967_296
  }
}

/** `count` finished workouts, oldest first, two routines in turn. */
export function trainedHistory(name: keyof typeof TRAINEES, count: number): Workout[] {
  const h: Habits = TRAINEES[name]
  const rnd = rng(name.length * 7919)
  // Three draws together, for most near the middle and a few far from it.
  const about = (mid: number, spread: number) => mid * (1 + spread * (rnd() + rnd() + rnd() - 1.5) * 2)
  return Array.from({ length: count }, (_, k): Workout => {
    const plan = ROUTINES[k % ROUTINES.length] ?? []
    const d = addDays('2026-06-01', k * 2)
    const start = instantAt(d, '17:00')
    let at = start
    const spend = (sec: number) => (at += Math.round(sec * 1000))
    // Some days go slower than others.
    const mood = about(1, 0.12)
    const entries = plan.map(([id, warm, sets, reps, restSec, sg]): Entry => {
      const target = { sets, reps, restSec, mode: 'reps' }
      const rows = Array.from({ length: warm + sets }, (_r, i) => ({
        w: 40,
        r: reps,
        ...(i < warm ? { phase: 'warmup' } : {})
      }))
      return { id, target, sets: rows, ...(sg ? { sg } : {}) }
    })
    const doSet = (e: Entry, i: number) => {
      const row = e.sets[i]
      if (!row) return
      spend(12 + about(h.repSec, 0.15) * (row.r ?? 0))
      Object.assign(row, { done: true, at })
    }
    const rest = (e: Entry, i: number) => {
      const half = e.sets[i + 1]?.phase === 'warmup' ? 0.5 : 1
      spend(about((e.target?.restSec ?? 0) * h.rest * half * mood, h.spread) + (rnd() < 0.04 ? 120 + rnd() * 240 : 0))
    }
    for (const [x, e] of entries.entries()) {
      // The second of a superset is done with the first.
      if (e.sg && entries[x - 1]?.sg === e.sg) continue
      const partner = e.sg ? entries[x + 1] : undefined
      spend(about(h.setup * mood, 0.35))
      e.sets.forEach((_s, i) => {
        doSet(e, i)
        if (partner) {
          spend(about(15, 0.3))
          doSet(partner, i)
          if (h.together) Object.assign(e.sets[i] ?? {}, { at: at - 3000 })
        }
        if (i < e.sets.length - 1) rest(e, i)
      })
    }
    return { id: `t${k}`, d, start, end: at + 60_000, entries }
  })
}
