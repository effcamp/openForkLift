// The gym's finished workouts, as nutrition reads them: day summaries (sets, volume, the best estimate of
// each lift). Nothing in the gym's records is trusted to have the right type.
import { LIFTS, e1rm, type LiftBest } from '@/lib/training'
import { addDays } from '@forklift/core/time'
import { clientToday } from '@/server/today'

/** The part of the gym's profile document that says how a person trains. */
export interface GymTrainingState {
  unit?: unknown
  workouts?: { d?: unknown; name?: unknown; start?: unknown; end?: unknown; prs?: unknown; entries?: { id?: unknown; easy?: unknown; sets?: { done?: unknown; w?: unknown; r?: unknown; phase?: unknown }[] }[] }[]
  customEx?: { id?: unknown; name?: unknown }[]
}

export interface WorkoutSummary {
  d: string
  name: string
  minutes: number | null
  sets: number
  prs: number
  /** working sets only, kg × reps */
  volumeKg?: number
  /** best estimated one-rep max per recognised lift in this session */
  lifts?: LiftBest[]
  /** when the session ended (epoch ms) */
  endMs?: number
}

type GymWorkout = NonNullable<GymTrainingState['workouts']>[number]
type GymEntry = NonNullable<NonNullable<GymWorkout>['entries']>[number]

type GymSet = NonNullable<NonNullable<GymEntry>['sets']>[number]

// A working set's load in kg; null for a warm-up (not training volume and not a strength
// estimate) and for numbers that cannot be true.
function workingKg(x: GymSet, lb: boolean): number | null {
  if (x?.phase === 'warmup' || typeof x?.w !== 'number' || typeof x?.r !== 'number') return null
  const kg = lb ? x.w * 0.45359237 : x.w
  return !(kg > 0) || !(x.r > 0) || kg > 1000 || x.r > 100 ? null : kg
}

// The entry's exercise: a known lift's key, else the name of the person's own exercise.
function liftOf(e: GymEntry, own: Map<string, string>): { id: string | null; key: string | null; name: string | null } {
  const id = typeof e?.id === 'string' ? e.id : null
  const key = id ? (LIFTS[id] ?? null) : null
  const name = id && !key ? (own.get(id) ?? null) : null
  return { id, key, name }
}

// The done sets of one entry: counted and their volume added to `t`, and each lift's best estimated 1RM into `best`.
// One made easier for the day (the gym's easy session) says nothing about strength.
function entryTotals(e: GymEntry, lb: boolean, own: Map<string, string>, best: Map<string, LiftBest>, t: { sets: number; volume: number }) {
  const { id, key, name } = liftOf(e, own)
  for (const x of e?.sets ?? []) {
    if (x?.done === false) continue
    t.sets++
    const kg = workingKg(x, lb)
    if (kg == null) continue
    t.volume += kg * (x.r as number)
    const est = id && e.easy !== true && (key || name) ? e1rm(kg, x.r as number) : null
    if (est && id && est > (best.get(id)?.e1rm ?? 0)) best.set(id, { id, key, name, e1rm: Math.round(est * 10) / 10 })
  }
}

function summaryOf(w: GymWorkout & { d: string }, lb: boolean, own: Map<string, string>): WorkoutSummary {
  const minutes = typeof w.start === 'number' && typeof w.end === 'number' && w.end > w.start ? Math.round((w.end - w.start) / 60_000) : null
  const t = { sets: 0, volume: 0 }
  const best = new Map<string, LiftBest>()
  for (const e of w.entries ?? []) entryTotals(e, lb, own, best, t)
  const { sets, volume } = t
  return {
    d: w.d,
    name: typeof w.name === 'string' && w.name.trim() ? w.name.trim().slice(0, 60) : 'Workout',
    minutes: minutes && minutes < 600 ? minutes : null,
    sets,
    prs: Array.isArray(w.prs) ? w.prs.length : 0,
    ...(volume > 0 ? { volumeKg: Math.round(volume) } : {}),
    ...(best.size ? { lifts: [...best.values()] } : {}),
    ...(typeof w.end === 'number' && w.end > 0 ? { endMs: w.end } : {}),
  }
}

/** Completed workouts as day summaries (the last 400 days), newest last. */
export function workoutSummaries(state: GymTrainingState, today = clientToday(null)): WorkoutSummary[] {
  const cutoff = addDays(today, -400)
  const out: WorkoutSummary[] = []
  const lb = state.unit === 'lb'
  const own = new Map<string, string>()
  for (const c of state.customEx ?? []) if (typeof c?.id === 'string' && typeof c.name === 'string' && c.name.trim()) own.set(c.id, c.name.trim().slice(0, 60))
  for (const w of state.workouts ?? []) {
    if (typeof w?.d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(w.d) || w.d < cutoff) continue
    out.push(summaryOf(w as GymWorkout & { d: string }, lb, own))
  }
  return out.sort((a, b) => a.d.localeCompare(b.d))
}
